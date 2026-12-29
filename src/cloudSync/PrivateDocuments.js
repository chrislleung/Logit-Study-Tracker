import {slotFor} from './customizationMedia';
import React, {useEffect,useState} from 'react';
import {deletePrivateDocument,storePrivateAsset} from './workspaceSecurity';

import {digest,readDocument} from './mediaExchange';

const prefix='asset:document:';
async function inventory(db) {
  const results=[];
  for (const key of await db.workspaceVault.toCollection().primaryKeys()) {
    if (!key.startsWith(prefix)) continue;
    const {id,name,size,hash}=await readDocument(db,key.slice(prefix.length));
    results.push({id,name,size,hash});
  }
  return results;
}
export default function PrivateDocuments({database,media,exchange}) {
  const [files,setFiles]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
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
      if (file.size>8*1024*1024 || !/\.pdf$/i.test(file.name) || /[\\/:*?"<>|\u202a-\u202e]/.test(file.name))
        throw new Error('Choose a PDF under 8 MiB.');
      const bytes=new Uint8Array(await file.arrayBuffer());
      if (String.fromCharCode(...bytes.slice(0,5))!=='%PDF-') throw new Error('Missing PDF signature.');
      const hash=await digest(bytes);
      if (files.some(f=>f.hash===hash)) throw new Error('This file is already saved.');
      const id=window.crypto.randomUUID();
      let binary='';
      for (let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      await storePrivateAsset(database,'document:'+id,{id,name:file.name,hash,size:file.size,body:btoa(binary)});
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
    <p>PDFs are encrypted locally. Making a PDF available shares its name, size and hash with your account. Other signed-in devices can request a copy. If direct transfer fails, Logit uses private temporary Storage for up to one hour from the request. Originals and exported copies remain outside Logit. Only open files you trust.</p>
    <label className="custom-file-upload">Save local PDF<input type="file" accept=".pdf" disabled={busy || !files} onChange={add}/></label>
    {files?.map(file=><div key={file.id} style={{overflowWrap:'anywhere'}}>
      {file.name} ({file.size} bytes)
      {exchange && (media.files.some(m=>m.media_id===file.id && m.source===media.device)
        ? <button disabled={busy} onClick={()=>act('withdraw',{media_id:file.id})}>Stop sharing PDF</button>
        : <button disabled={busy} onClick={()=>act('publish',{media_id:file.id,filename:file.name,bytes:file.size,digest:file.hash})}>Make PDF available</button>)}
      <button onClick={()=>download(file.id)}>Export plaintext PDF</button>
      <button onClick={async ()=>{
        if (!window.confirm('Remove this encrypted local copy?')) return;
        try {
          if (exchange && media.files.some(m=>m.media_id===file.id && m.source===media.device))
            await exchange.act('withdraw',{media_id:file.id});
          await deletePrivateDocument(database,file.id);
          setFiles(old=>old.filter(f=>f.id!==file.id));setMessage('Local copy removed.');
        } catch {setMessage('Could not remove this copy.');}
      }}>Remove local PDF</button>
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
      {media.files.filter(m=>!slotFor(m) && m.source!==media.device && !files?.some(f=>f.hash===m.digest)).map(m=>
        <div key={m.source+m.media_id+m.digest} style={{overflowWrap:'anywhere'}}>
          {m.filename} · {m.bytes} bytes · unavailable locally
          <button disabled={busy || media.tickets.some(t=>t.media_id===m.media_id && t.recipient===media.device)}
            onClick={()=>act('request',{source:m.source,media_id:m.media_id,digest:m.digest})}>Request PDF</button>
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
