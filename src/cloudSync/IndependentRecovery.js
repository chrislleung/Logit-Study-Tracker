import React,{useRef,useState} from 'react';
import Dexie from 'dexie';
import {protectedWrite,readPrivateAsset,storePrivateAsset} from './workspaceSecurity';
import {mergeWorkspace,parseWorkspace,exportWorkspace,serializeWorkspace,clean,PORTABLE_ENTITIES} from './portability';
import {preferences} from './developmentImport';
import {describe,inspectMedia} from './ArchiveMedia';
import {writer,readArchive} from './independentArchive';

const files=(...args)=>window.logitDesktop.independentFiles(...args);
export async function localSource(id) {
  return {size:await files('size',id),read:async(start,n)=>new Uint8Array(await files('read',id,start,n))};
}
export async function retain(db,password,size,signal) {
  const id=await files('begin');
  try {
    const out=await writer(id,password,size,bytes=>files('append',id,bytes),signal);
    await db.transaction('r',db.tables,async()=>{
      const data=JSON.parse(serializeWorkspace(await exportWorkspace(db)));
      data.review=clean(await db.workspaceMeta.where('workspaceId').startsWith('review:').toArray());
      await Dexie.waitFor(out.add(data));
      let last='asset:';
      for (;;) {
        const keys=await db.workspaceVault.where(':id').above(last).limit(32).primaryKeys();
        if(!keys.length) break;
        for(const key of keys) {
          last=key;
          if(!/^asset:(portrait$|preferences$|document:|edition:)/.test(key)) continue;
          const value=await readPrivateAsset(db,key.slice(6));
          await Dexie.waitFor(out.add({key,value:key==='asset:preferences'?preferences(value):value}));
        }
      }
    });
    await out.finish();
    await recover(await localSource(id),password,signal);
    signal.throwIfAborted();
    await files('publish',id);
  } catch(error) {
    await files('abort',id).catch(()=>{});
    throw error;
  }
}

export async function recover(source,password,signal,db,legacy=false) {
  const account=db?.__logitWorkspaceAccountId;
  const run=async()=>{
    const iterator=readArchive(source,password,signal);
    const wait=promise=>db?Dexie.waitFor(promise):promise;
    const first=await wait(iterator.next());
    const data=parseWorkspace(JSON.stringify(first.value));
    const result={records:Object.values(data.entities).reduce((n,t)=>n+t.length,0),
      seconds:data.entities.sessions.reduce((n,row)=>n+(row.deletedAt?0:row.durationSeconds||0),0),media:0,added:0};
    if(db) {
      if(account!==db.__logitWorkspaceAccountId) throw Error('Workspace changed');
      result.merge=await mergeWorkspace(db,data);
    }
    const reviews=first.value.review || [];
    if(!Array.isArray(reviews)) throw Error('Invalid review data');
    for(const row of reviews) {
      if(!/^review:[\w-]+$/.test(row.workspaceId) || !PORTABLE_ENTITIES.includes(row.entity)) throw Error('Invalid review entry');
      if(db && !await db.workspaceMeta.get(row.workspaceId)) await db.workspaceMeta.add(clean(row));
    }
    let previous='';
    if(legacy) {data.assets={};data.review=reviews;}
    for (;;) {
      const next=await wait(iterator.next());
      if(next.done) break;
      const {key,value}=next.value;
      if(typeof key!=='string' || key<=previous) throw Error('Invalid archive order');
      previous=key;
      if(legacy) data.assets[key]=value;
      if(key==='asset:preferences') {
        const settings=preferences(value);
        if(account) await storePrivateAsset(db,'preferences',{...settings,...await readPrivateAsset(db,'preferences')});
        if(!settings.studyTrackerLeftGif && !settings.studyTrackerRightGif) continue;
      }
      const items=await wait(inspectMedia({format:'logit-workspace',version:1,assets:{[key]:value}}));
      result.media+=items.length;
      if(account) for(const item of items) {
        if(await describe(db,item)==='Already saved') continue;
        await storePrivateAsset(db,item.id,item.value);
        result.added++;
      }
    }
    signal?.throwIfAborted();
    if(db && account!==db.__logitWorkspaceAccountId) throw Error('Workspace changed');
    return legacy?data:result;
  };
  if(!db) return run();
  await window.logitDesktop.developmentSpace(source.size);
  return protectedWrite(db,db.tables,run);
}

export default function IndependentRecovery({db}) {
  const [file,select]=useState(null);
  const [preview,show]=useState(null);
  const [message,report]=useState('');
  const [busy,setBusy]=useState(false);
  const controller=useRef();
  const pin=useRef();
  async function open(merge) {
    setBusy(true);report('Verifying archive…');
    controller.current=new AbortController();
    try {
      if(merge && (preview.db!==db || preview.account!==db.__logitWorkspaceAccountId)) throw Error('Workspace changed');
      const source={size:file.size,read:async(start,n)=>new Uint8Array(await file.slice(start,start+n).arrayBuffer())};
      const info=await recover(source,pin.current.value,controller.current.signal,merge?db:null);
      if(!merge) {
        show({db,account:db.__logitWorkspaceAccountId});
        report('Verified '+info.records+' records, '+info.seconds+' study seconds and '+info.media+' media entries.');
      } else {
        pin.current.value='';show(null);
        window.dispatchEvent(new Event('logit-documents'));
        report('Imported '+info.merge.inserted+' records and '+info.added+' media versions. Retained '+info.merge.review+' for review. Restart to refresh.');
      }
    } catch(error) {show(null);report('Recovery stopped. '+error.message);}
    finally {setBusy(false);}
  }
  return <details>
    <summary>Recover encrypted copy</summary>
    <p>{db.__logitWorkspaceAccountId?'Missing study records will sync to this account. Missing settings and media stay local.':'Guest imports study records only. Keep this encrypted file to recover media and preferences into an unlocked account.'}</p>
    <input aria-label="Encrypted copy file" type="file" accept=".logit" disabled={busy} onChange={e=>{select(e.target.files[0]);show(null);report('');}}/>
    <input aria-label="Recovery passphrase" type="password" ref={pin} disabled={busy} onChange={()=>show(null)}/>
    <button disabled={!file || busy} onClick={()=>open(false)}>Verify encrypted copy</button>
    {preview && <button disabled={busy} onClick={()=>open(true)}>Merge encrypted copy</button>}
    {busy && <button onClick={()=>controller.current.abort()}>Cancel recovery</button>}
    <p role="status">{message}</p>
  </details>;
}
