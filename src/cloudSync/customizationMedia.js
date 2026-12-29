import {readPrivateAsset,storePrivateAsset} from './workspaceSecurity';

const slots={
  '00000000-0000-4000-8000-000000000001':'portrait',
  '00000000-0000-4000-8000-000000000002':'left',
  '00000000-0000-4000-8000-000000000003':'right'
};
const preference={left:'studyTrackerLeftGif',right:'studyTrackerRightGif'};
export const mediaIdFor=slot=>Object.keys(slots).find(id=>slots[id]===slot);
export const slotFor=item=>slots[item.media_id];
const edition=item=>'edition:'+item.media_id+':'+item.digest;

export async function digest(bytes) {
  const hash=await window.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}

export function verifyImage(file,bytes) {
  const [slot,format]=file.filename.split('.');
  const head=String.fromCharCode(...bytes.slice(0,12));
  const valid={gif:/^GIF8[79]a/.test(head),png:head.startsWith('\x89PNG\r\n\x1a\n'),
    jpeg:bytes[0]===255 && bytes[1]===216 && bytes[2]===255,
    webp:head.startsWith('RIFF') && head.endsWith('WEBP')};
  if (bytes.length>2097152 || !valid[format] || slot!==slotFor(file)) throw Error('Invalid customization');
}

async function current(db,slot) {
  if (slot==='portrait') return readPrivateAsset(db,'portrait');
  return (await readPrivateAsset(db,'preferences'))?.[preference[slot]];
}

async function retain(db,item,url) {
  const key=edition(item);
  if (!await db.workspaceVault.get('asset:'+key))
    await storePrivateAsset(db,key,{filename:item.filename,url});
}

export async function readEdition(db,item) {
  const stored=await readPrivateAsset(db,edition(item));
  const bytes=Uint8Array.from(atob(stored.url.split(',')[1]),ch=>ch.charCodeAt(0));
  verifyImage(item,bytes);
  return {bytes,size:bytes.length,hash:await digest(bytes)};
}

export async function selectEdition(db,item) {
  const stored=await readPrivateAsset(db,edition(item));
  const slot=slotFor(item);
  if (!stored || (await readEdition(db,item)).hash!==item.digest) throw Error('Version unavailable');
  if (slot==='portrait') await storePrivateAsset(db,'portrait',stored.url);
  else {
    const settings=await readPrivateAsset(db,'preferences');
    await storePrivateAsset(db,'preferences',{...settings,[preference[slot]]:stored.url});
  }
  window.dispatchEvent(new CustomEvent('logit-customization',{detail:{slot,url:stored.url}}));
}

export async function receiveEdition(db,item,bytes,body) {
  verifyImage(item,bytes);
  const format=item.filename.split('.')[1];
  await retain(db,item,'data:image/'+format+';base64,'+body);
  if ((await readEdition(db,item)).hash!==item.digest) throw Error('Verification failed');
  if (!await current(db,slotFor(item))) await selectEdition(db,item);
}

export async function editions(db) {
  const list=[];
  for (const key of await db.workspaceVault.toCollection().primaryKeys()) {
    if (!key.startsWith('asset:edition:')) continue;
    const [,,media_id,digest]=key.split(':');
    const {filename,url}=await readPrivateAsset(db,key.slice(6));
    const item={media_id,digest,filename,url};
    list.push({...item,active:url===await current(db,slotFor(item))});
  }
  return list;
}

export async function synchronizeImages(db,result,rpc) {
  const threshold=(await readPrivateAsset(db,'media-policy'))?.threshold ?? 524288;
  const {files,device,tickets}=result;
  const latest=new Map();
  for (const m of files) {
    if (!slotFor(m) || m.source===device) continue;
    const key=m.source+m.media_id;
    if (!latest.has(key) || m.created_at>latest.get(key).created_at) latest.set(key,m);
  }
  const available=[];
  for (const [media_id,slot] of Object.entries(slots)) {
    const url=await current(db,slot);
    const type=/^data:image\/(gif|png|jpeg|webp);base64,/.exec(url || '')?.[1];
    const mine=files.filter(m=>m.source===device && m.media_id===media_id);
    if (!type || !threshold) {
      if (mine.length) await rpc('withdraw',{media_id});
      continue;
    }
    const bytes=Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0));
    const item={media_id,filename:slot+'.'+type,digest:await digest(bytes),bytes:bytes.length};
    if (mine.some(m=>m.digest===item.digest)) continue;
    if (slot!=='portrait' && type!=='gif') continue;
    verifyImage(item,bytes);
    await retain(db,item,url);
    await rpc('publish',item);
  }
  for (const file of latest.values()) {
    if (await db.workspaceVault.get('asset:'+edition(file))) continue;
    available.push(file);
    if (threshold<file.bytes || tickets.some(t=>t.media_id===file.media_id && t.recipient===device)) continue;
    if (await db.workspaceVault.get('asset:declined:'+edition(file))) continue;
    await rpc('request',{source:file.source,media_id:file.media_id,digest:file.digest});
    break;
  }
  return {threshold,available};
}
