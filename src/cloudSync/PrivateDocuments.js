import React, {useEffect,useState} from 'react';
import {deletePrivateDocument,readPrivateAsset,storePrivateAsset} from './workspaceSecurity';

const prefix='asset:document:';
async function digest(bytes) {
  const hash=await window.crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
}
async function readDocument(db,id) {
  const record=await readPrivateAsset(db,'document:'+id);
  const bytes=Uint8Array.from(atob(record.body),ch=>ch.charCodeAt(0));
  if (record.id!==id || bytes.length!==record.size || await digest(bytes)!==record.hash)
    throw new Error('File verification failed');
  return {...record,bytes};
}
async function inventory(db) {
  const results=[];
  for (const key of await db.workspaceVault.toCollection().primaryKeys()) {
    if (!key.startsWith(prefix)) continue;
    const {id,name,size,hash}=await readDocument(db,key.slice(prefix.length));
    results.push({id,name,size,hash});
  }
  return results;
}
export default function PrivateDocuments({database}) {
  const [files,setFiles]=useState(null);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    inventory(database).then(setFiles).catch(()=>setMessage('Cannot verify local files. No files were removed.'));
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
  return <section>
    <h4>Private documents</h4>
    <p>Encrypted PDF copies stay on this device. Originals and exported copies remain outside Logit. Only open files you trust.</p>
    <label className="custom-file-upload">Save local PDF<input type="file" accept=".pdf" disabled={busy || !files} onChange={add}/></label>
    {files?.map(file=><div key={file.id} style={{overflowWrap:'anywhere'}}>
      {file.name} ({file.size} bytes)
      <button onClick={()=>download(file.id)}>Export plaintext PDF</button>
      <button onClick={async ()=>{
        if (!window.confirm('Remove this encrypted local copy?')) return;
        try {
          await deletePrivateDocument(database,file.id);
          setFiles(old=>old.filter(f=>f.id!==file.id));setMessage('Local copy removed.');
        } catch {setMessage('Could not remove this copy.');}
      }}>Remove local PDF</button>
    </div>)}
    {message && <p role="status">{message}</p>}
  </section>;
}
