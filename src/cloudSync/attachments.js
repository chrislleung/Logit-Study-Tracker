import {readPrivateAsset,storePrivateAsset} from './workspaceSecurity';
import {digest} from './customizationMedia';

export const documentTypes='.pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.docx,.xlsx,.pptx,.odt';
export const documentLimit=8*1024*1024;
export const formatOf=name=>name.split('.').pop().toLowerCase();
export const labelOf=name=>formatOf(name)==='pdf'?'PDF':'attachment';

export function validateDocument(name,size,bytes) {
  if (typeof name!=='string' || name.length>160 || !name.includes('.') ||
      !documentTypes.split(',').includes('.'+formatOf(name)) || /^[. ]/.test(name) ||
      /[\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/.test(name) ||
      Array.from(name).some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127) ||
      /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) throw Error('Unsupported or unsafe filename.');
  if (!Number.isInteger(size) || size<1 || size>documentLimit) throw Error('Choose a nonempty document up to 8 MiB.');
  if (!bytes) return;
  if (bytes.length!==size) throw Error('File length changed.');
  const head=String.fromCharCode(...bytes.slice(0,12));
  const type=formatOf(name);
  if (['txt','md','csv'].includes(type)) {
    if (bytes.includes(0)) throw Error('Binary data in text file.');
    new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    return;
  }
  // Office containers are kept opaque. Never unpack or execute received files.
  const signatures={
    pdf:head.startsWith('%PDF-'),png:head.startsWith('\x89PNG\r\n\x1a\n'),
    gif:/^GIF8[79]a/.test(head),webp:head.startsWith('RIFF') && head.endsWith('WEBP'),
    jpg:head.startsWith('\xff\xd8\xff')
  };
  const valid=['docx','xlsx','pptx','odt'].includes(type) ? head.startsWith('PK\x03\x04')
    : signatures[type==='jpeg'?'jpg':type];
  if (!valid) throw Error('File signature does not match its extension.');
}

export async function readDocument(db,id) {
  return verifyDocument(id,await readPrivateAsset(db,'document:'+id));
}

export async function verifyDocument(id,record) {
  if (!record) throw Error('Document unavailable on this device.');
  const bytes=Uint8Array.from(atob(record.body),ch=>ch.charCodeAt(0));
  validateDocument(record.name,record.size,bytes);
  if (record.id!==id || await digest(bytes)!==record.hash) throw Error('File verification failed.');
  return {...record,mediaId:record.mediaId || id,bytes};
}

export async function readVersion(db,ticket) {
  const version=ticket.media_id+':'+ticket.digest;
  const id=await db.workspaceVault.get('asset:document:'+version)?version:ticket.media_id;
  const record=await readDocument(db,id);
  if (record.mediaId!==ticket.media_id || record.hash!==ticket.digest || record.name!==ticket.filename ||
      (record.subjectKey || null)!==(ticket.subject_key || null)) throw Error('Source version changed.');
  return record;
}

export async function storeDocument(db,{mediaId,name,hash,subjectKey=null},bytes) {
  validateDocument(name,bytes.length,bytes);
  if (await digest(bytes)!==hash) throw Error('Attachment hash mismatch.');
  const id=mediaId+':'+hash;
  if (await db.workspaceVault.get('asset:document:'+id)) {
    const existing=await readDocument(db,id);
    if (existing.name!==name || existing.subjectKey!==subjectKey) throw Error('Conflicting metadata for this version.');
    return;
  }
  let binary='';
  for (let offset=0;offset<bytes.length;offset+=16384)
    binary+=String.fromCharCode(...bytes.subarray(offset,offset+16384));
  await storePrivateAsset(db,'document:'+id,{id,mediaId,name,hash,subjectKey,size:bytes.length,body:btoa(binary)});
  if ((await readDocument(db,id)).hash!==hash) throw Error('Attachment readback failed.');
}
