import TurnSettings from './TurnSettings';
import {slotFor} from './customizationMedia';
import React, {useEffect,useState} from 'react';
import {deletePrivateDocument,readPrivateAsset,storePrivateAsset} from './workspaceSecurity';

import {digest} from './customizationMedia';
import {documentTypes,labelOf,readDocument,storeDocument,validateDocument} from './attachments';
import {liveQuery} from 'dexie';

const prefix='asset:document:';
async function inventory(db) {
  const results=[];
  for (const key of await db.workspaceVault.toCollection().primaryKeys()) {
    if (!key.startsWith(prefix)) continue;
    const {id,mediaId,name,size,hash,subjectKey}=await readDocument(db,key.slice(prefix.length));
    const selected=await readPrivateAsset(db,'preferred:'+mediaId);
    results.push({id,mediaId,name,size,hash,subjectKey,selected:selected===hash});
  }
  return results;
}
export default function PrivateDocuments({database,media,exchange}) {
  const [files,setFiles]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [subjects,setSubjects]=useState([]);
  const [subject,setSubject]=useState('');
  const [version,setVersion]=useState('');
  useEffect(()=>{
    const sub=liveQuery(()=>database.subjects.toArray()).subscribe(setSubjects);
    return ()=>sub.unsubscribe();
  },[database]);
  const courseName=key=>subjects.find(s=>s.stableId===key && !s.deletedAt)?.name || 'Class missing or deleted';
  const published=file=>media?.files.some(m=>m.source===media.device && m.media_id===file.mediaId && m.digest===file.hash);
  useEffect(()=>{
    const refresh=()=>inventory(database).then(setFiles).catch(()=>setMessage('Cannot verify local files. No files were removed.'));
    refresh();
    window.addEventListener('logit-documents',refresh);
    return ()=>window.removeEventListener('logit-documents',refresh);
  },[database]);
  async function add(event) {
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    setBusy(true);
    try {
      validateDocument(file.name,file.size);
      await window.logitDesktop?.developmentSpace?.(file.size);
      const bytes=new Uint8Array(await file.arrayBuffer());
      const hash=await digest(bytes);
      const parent=files.find(f=>f.id===version);
      if (version && !parent) throw Error('Choose the document again.');
      const subjectKey=parent?parent.subjectKey:subject || null;
      if (files.some(f=>f.hash===hash && (parent ? f.mediaId===parent.mediaId :
          f.name===file.name && (f.subjectKey || null)===subjectKey))) throw Error('This file is already saved.');
      await storeDocument(database,{mediaId:parent?.mediaId || window.crypto.randomUUID(),name:file.name,hash,subjectKey},bytes);
      setVersion('');
      setFiles(await inventory(database));
      setMessage('Verified and saved on this device.');
    } catch(error){setMessage(error.message);}
    finally {setBusy(false);}
  }
  async function download(id) {
    try {
      const {bytes,name}=await readDocument(database,id);
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
      link.download=name;
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    } catch {setMessage('Unable to verify this file.');}
  }
  async function act(action,args) {
    setBusy(true);
    try {await exchange.act(action,args);setMessage('');}
    catch {setMessage('Media action failed. Check your connection and device access.');}
    finally {setBusy(false);}
  }
  return <section>
    <h4>Private documents</h4>
    {exchange && <TurnSettings db={database}/>}
    <p>Files are encrypted locally. Sharing sends the name, class link, size and hash to your account. A failed direct transfer can use private Storage for up to one hour. Only open files you trust.</p>
    <label>Attach to class
      <select value={subject} disabled={!!version} onChange={e=>setSubject(e.target.value)}>
        <option value="">No class</option>
        {subjects.filter(s=>!s.deletedAt && s.stableId).map(s=><option key={s.id} value={s.stableId}>{s.name} (#{s.id})</option>)}
      </select>
    </label>
    {!!files?.length && <label>Document version
      <select value={version} onChange={e=>setVersion(e.target.value)}>
        <option value="">New document</option>
        {files.map(f=><option key={f.id} value={f.id}>New version of {f.name} · {f.hash.slice(0,8)}</option>)}
      </select>
    </label>}
    <div><label className="custom-file-upload">Save local PDF<input type="file" accept=".pdf" disabled={busy || !files} onChange={add}/></label>
    <label className="custom-file-upload">Save attachment<input type="file" accept={documentTypes} disabled={busy || !files} onChange={add}/></label></div>
    <small>Up to 8 MiB · PDF, Office Open XML, ODT, text, Markdown, CSV and images</small>
    {files?.map(file=><div key={file.id} style={{overflowWrap:'anywhere',padding:'6px 0'}}>
      {file.name} ({file.size} bytes) · {file.hash.slice(0,8)}
      {file.subjectKey && <div>Class · {courseName(file.subjectKey)}</div>}
      {files.some(f=>f.mediaId===file.mediaId && f.hash!==file.hash) && <div>
        Competing versions · <button disabled={file.selected} onClick={async()=>{
          try {
            await readDocument(database,file.id);
            await storePrivateAsset(database,'preferred:'+file.mediaId,file.hash);
            setFiles(await inventory(database));
          } catch {setMessage('Unable to verify the selected version.');}
        }}>{file.selected?'Preferred on this device':'Prefer this version'}</button>
      </div>}
      {exchange && (published(file)
        ? <button disabled={busy} onClick={()=>act('withdraw',{media_id:file.mediaId,digest:file.hash})}>Stop sharing {labelOf(file.name)}</button>
        : <button disabled={busy} onClick={()=>act('publish',{media_id:file.mediaId,filename:file.name,bytes:file.size,digest:file.hash,subject_key:file.subjectKey})}>Make {labelOf(file.name)} available</button>)}
      <button onClick={()=>download(file.id)}>Export plaintext {labelOf(file.name)}</button>
      <button onClick={async ()=>{
        if (!window.confirm('Remove this encrypted local copy?')) return;
        try {
          if (published(file)) await exchange.act('withdraw',{media_id:file.mediaId,digest:file.hash});
          await deletePrivateDocument(database,file.id);
          setFiles(old=>old.filter(f=>f.id!==file.id));setMessage('Local copy removed.');
        } catch {setMessage('Could not remove this copy.');}
      }}>Remove local {labelOf(file.name)}</button>
    </div>)}
    {exchange && <>
      <h4>Media transfers</h4>
      <label>Automatic profile photo and GIF exchange
        <select value={media.threshold ?? 524288} onChange={e=>act('policy',{threshold:Number(e.target.value)})}>
          <option value="0">Off</option><option value="131072">128 KiB</option>
          <option value="524288">512 KiB</option><option value="2097152">2 MiB</option>
        </select>
      </label>
      <p>When enabled, Logit advertises your images to this account. Larger images require a request. Choose between versions in Sync Center.</p>
      {media.imageError && <p>Image exchange paused. Check the file type and transfer limits.</p>}
      {media.available?.map(m=><div key={m.source+m.media_id}>{m.filename} · {m.bytes} bytes
        <button disabled={busy} onClick={()=>act('request',{source:m.source,media_id:m.media_id,digest:m.digest})}>Request image</button>
      </div>)}
      {media.offline && <small>Waiting for a connection</small>}
      {media.files.filter(m=>!slotFor(m) && m.source!==media.device && !files?.some(f=>f.hash===m.digest && f.mediaId===m.media_id)).map(m=>
        <div key={m.source+m.media_id+m.digest} style={{overflowWrap:'anywhere'}}>
          {m.filename} · {m.bytes} bytes · unavailable locally
          {m.subject_key && <div>Class · {courseName(m.subject_key)}</div>}
          <button disabled={busy || media.tickets.some(t=>t.media_id===m.media_id && t.recipient===media.device)}
            onClick={()=>act('request',{source:m.source,media_id:m.media_id,digest:m.digest})}>Request {labelOf(m.filename)}</button>
        </div>)}
      {media.tickets.map(t=><div key={t.id}>{t.filename} · {t.waiting?'Waiting for source':media.progress[t.id] || 'Queued'}
        {/retrying|Interrupted/.test(media.progress[t.id]) && <button disabled={busy} onClick={()=>act('retry',{id:t.id})}>Retry transfer</button>}
        <button disabled={busy} onClick={()=>act('cancel',{id:t.id})}>Cancel transfer</button>
      </div>)}
      {media.receipt && <p role="status">{media.receipt}</p>}
    </>}
    {message && <p role="status">{message}</p>}
  </section>;
}
