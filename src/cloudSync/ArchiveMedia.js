import React,{useState} from 'react';
import {readPrivateAsset,storePrivateAsset,protectedWrite} from './workspaceSecurity';
import {verifyDocument} from './attachments';
import {digest,slotFor,mediaIdFor,verifyImage} from './customizationMedia';

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const unsafe=()=>{throw Error('Invalid archive media. No files were imported.');};

export async function inspectMedia(source) {
  if (source?.format!=='logit-workspace' || source.version!==1 || !source.assets ||
      typeof source.assets!=='object' || Array.isArray(source.assets)) unsafe();
  const items=new Map();
  async function image(slot,url,key) {
    const type=typeof url==='string' && /^data:image\/(png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.exec(url)?.[1];
    if (!type || url.length>3000000 || !slot || (slot!=='portrait' && type!=='gif')) unsafe();
    const bytes=Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0));
    const filename=slot+'.'+type;
    const media_id=mediaIdFor(slot);
    verifyImage({filename,media_id},bytes);
    const id='edition:'+media_id+':'+await digest(bytes);
    if (key && key!=='asset:'+id) unsafe();
    items.set(id,{id,label:filename,value:{url,filename}});
  }
  const entries=Object.entries(source.assets);
  if (entries.length>1000) unsafe();
  for (const [key,value] of entries) {
    if (key==='asset:portrait') await image('portrait',value);
    else if (key==='asset:preferences') {
      if (value?.studyTrackerLeftGif) await image('left',value.studyTrackerLeftGif);
      if (value?.studyTrackerRightGif) await image('right',value.studyTrackerRightGif);
    } else if (key.startsWith('asset:edition:')) {
      await image(slotFor({media_id:key.split(':')[2]}),value?.url,key);
    } else if (key.startsWith('asset:document:')) {
      if (typeof value?.body!=='string' || value.body.length>11200000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value.body) ||
          typeof value.id!=='string' || typeof value.hash!=='string' ||
          !/^[a-f0-9]{64}$/.test(value.hash) || key!=='asset:document:'+value.id) unsafe();
      const {mediaId,name,size,hash,body,subjectKey=null}=await verifyDocument(value.id,value);
      if (typeof mediaId!=='string' || !uuid.test(mediaId) || slotFor({media_id:mediaId}) ||
          (subjectKey!==null && (typeof subjectKey!=='string' || !subjectKey.trim() || subjectKey.length>200))) unsafe();
      const id=mediaId+':'+hash;
      if (value.id!==mediaId && value.id!==id) unsafe();
      const item={id:'document:'+id,label:name,value:{id,mediaId,name,size,hash,body,subjectKey}};
      const previous=items.get(item.id);
      if (previous && JSON.stringify(previous)!==JSON.stringify(item)) unsafe();
      items.set(item.id,item);
    } else unsafe();
  }
  if (!items.size) throw Error('No supported media found in this archive.');
  return Array.from(items.values());
}

export async function describe(db,item) {
  let existing=await readPrivateAsset(db,item.id);
  if (!existing && item.value.mediaId) {
    const legacy=await readPrivateAsset(db,'document:'+item.value.mediaId);
    if (legacy?.hash===item.value.hash) existing=legacy;
  }
  if (existing) {
    if (item.value.hash && (existing.hash!==item.value.hash || existing.body!==item.value.body || existing.name!==item.value.name || (existing.subjectKey ?? null)!==item.value.subjectKey))
      throw Error('A matching version has different metadata. Existing files are unchanged.');
    if (item.value.url && existing.url!==item.value.url) throw Error('Saved image differs. Existing files are unchanged.');
    return 'Already saved';
  }
  const key=item.value.subjectKey;
  if (!key) return 'New local version';
  const matches=await db.subjects.where('stableId').equals(key).toArray();
  return matches.length===1 && !matches[0].deletedAt?'Class · '+matches[0].name:'Missing or deleted class · link retained';
}

export default function ArchiveMedia({db,refresh}) {
  const [plan,show]=useState(null);
  const [busy,wait]=useState(false);
  const [message,report]=useState('');
  async function preview(event) {
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    wait(true);show(null);report('Checking media…');
    try {
      if (file.size>128*1024*1024) throw Error('Media archive exceeds 128 MiB.');
      const items=await inspectMedia(JSON.parse(await file.text()));
      for (const item of items) item.status=await describe(db,item);
      show({items,account:db.__logitWorkspaceAccountId});report('');
    } catch(error){report(error instanceof SyntaxError?'Invalid archive JSON.':error.message);}
    finally {wait(false);}
  }
  async function restore() {
    wait(true);
    try {
      await window.logitDesktop.developmentSpace(new Blob([JSON.stringify(plan.items)]).size);
      const count=await protectedWrite(db,[],async()=>{
        if (!plan.account || db.__logitWorkspaceAccountId!==plan.account) throw Error('Account changed');
        let added=0;
        for (const item of plan.items) {
          const status=await describe(db,item);
          if (status==='Already saved') continue;
          if (status!==item.status) throw Error('Workspace changed. Preview the archive again.');
          await storePrivateAsset(db,item.id,item.value);
          added++;
        }
        return added;
      });
      show(null);refresh();report('Recovered '+count+' new media versions.');
    } catch(error){report(error.message);}
    finally {wait(false);}
  }
  return <details>
    <summary>Recover independent archive media</summary>
    <p>Use an independent JSON export you trust. Import study records separately. Files remain local. Choose saved images in Sync Center to activate them.</p>
    <label>Preview archive media<input disabled={busy} type="file" accept=".json" onChange={preview}/></label>
    {plan && <>
      {plan.items.map(item=><p key={item.id}>{item.label} · {item.status}</p>)}
      <button disabled={busy} onClick={restore}>Recover missing media</button>
      <button disabled={busy} onClick={()=>show(null)}>Cancel media recovery</button>
    </>}
    <div role="status">{message}</div>
  </details>;
}
