import ImportReview from './ImportReview';
import PrivateDocuments from './PrivateDocuments';
import {editions,selectEdition} from './customizationMedia';
import {findOverlaps} from './timers';
import React, { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { academic, resolveStoredConflict } from './conflicts';
import { deleteRecord, canRestore, recoveryDeadline, restoreRecord } from './persistence';

function Resolution({ db, row, run }) {
  const [choices,setChoices] = useState({});
  const fields = row.fields || [];
  return <fieldset style={{minWidth:0, marginBottom:14}}>
    <legend>{row.entity} &middot; {row.localPayload.name || row.localPayload.subject || row.recordId}</legend>
    {fields.map(({field,local,remote}) => {
      const selected = choices[field] || {};
      const change = value => setChoices(old => ({ ...old, [field]:value }));
      return <div key={field} style={{marginBottom:12}}>
        <strong>{field}</strong>
        <div>Local &middot; {JSON.stringify(local) ?? 'Absent'}</div>
        <div>Remote &middot; {JSON.stringify(remote) ?? 'Absent'}</div>
        <select aria-label={'Resolve '+field} value={selected.choice || ''} onChange={e => change({choice:e.target.value})}>
          <option value="">Choose a value</option>
          <option value="local">Local</option><option value="remote">Remote</option>
          {['string','number'].includes(typeof local) && !/Id$|At$|Time$/.test(field) && <option value="custom">Custom</option>}
        </select>
        {selected.choice === 'custom' && <input aria-label={'Custom '+field} required type={typeof local === 'number' ? 'number' : 'text'}
          onChange={e => change({choice:'custom',customValue:typeof local === 'number' ? e.target.valueAsNumber : e.target.value})}/>}
      </div>;
    })}
    {row.fields ? <button disabled={fields.some(f => !choices[f.field]?.choice)}
      onClick={() => run(() => resolveStoredConflict(db,row.id,{ choices,revision:row.revision }))}>Apply resolution</button>
      : <p>Waiting for both versions. Sync again before resolving.</p>}
  </fieldset>;
}

export default function SyncCenter({ database:db,media,exchange,status,color,onClose }) {
  const [state,setState] = useState({conflicts:[],deleted:[],pending:0,queue:[],overlaps:[]});
  const [images,setImages]=useState([]);
  useEffect(()=>{
    const refresh=()=>editions(db).then(setImages).catch(()=>setImages([]));
    refresh();
    window.addEventListener('logit-documents',refresh);
    return ()=>window.removeEventListener('logit-documents',refresh);
  },[db]);
  const [message,setMessage] = useState('');
  const [now,setNow] = useState(Date.now);
  useEffect(() => {
    const sub = liveQuery(async () => ({
      overlaps:findOverlaps((await db.sessions.toArray()).filter(row=>row.timerId)),
      queue:await db.syncOutbox.where('status').anyOf('pending','retry','expired').toArray(),
      conflicts:await db.syncConflicts.where('status').equals('open').toArray(),
      pending:await db.syncOutbox.where('status').anyOf('pending','retry').count(),
      deleted:(await Promise.all(academic.map(async entity =>
        (await db[entity].where('deletedAt').above('').toArray()).map(row => ({entity,row}))))).flat()
    })).subscribe(setState);
    const clock = setInterval(() => setNow(Date.now()),30000);
    return () => { sub.unsubscribe(); clearInterval(clock); };
  },[db]);
  const run = async action => {
    try { await action(); setMessage('Saved on this device. Changes sync automatically.'); }
    catch (error) { setMessage(error.message); }
  };
  const deleted = state.deleted.filter(({row}) => canRestore(row));
  return <section aria-label="Sync Center" style={{overflowWrap:'anywhere',lineHeight:1.5}}>
    <button style={{float:'right'}} onClick={onClose}>Back</button>
    <h3 style={{color,marginTop:0}}>Sync Center</h3>
    <p>{status} &middot; {state.pending} pending</p>
    {message && <p role="status">{message}</p>}
    {!!images.length && <details><summary>Media versions ({images.length})</summary>
      <p>Choosing a version changes the local image. Other versions stay encrypted on this device.</p>
      {images.map(item=><div key={item.media_id+item.digest}>
        <img width="40" height="40" alt={item.filename} src={item.url}/>
        {item.filename} · {item.digest.slice(0,10)}
        <button disabled={item.active} onClick={async()=>{
          try { await selectEdition(db,item);setImages(await editions(db));setMessage('Local version selected.'); }
          catch {setMessage('Could not verify or switch versions.');}
        }}>{item.active?'Current':'Use this version'}</button>
      </div>)}
    </details>}
    <details><summary>Sync activity ({state.queue.length})</summary>
      {state.queue.some(op=>op.status==='retry') &&
        <button disabled={status==='syncing'} onClick={()=>window.dispatchEvent(new Event('logit-retry'))}>Retry failed operations</button>}
      {state.queue.map(op => <p key={op.operationId}>{op.entity} &middot; {op.type} &middot; {op.status} &middot; {op.attempt || 0} retries</p>)}
    </details>
    <ImportReview db={db}/>
    {exchange && <details><summary>Media transfers ({media.tickets.length})</summary>
      <PrivateDocuments database={db} media={media} exchange={exchange}/>
    </details>}
    {!!state.overlaps.length && <details>
      <summary>Overlapping study timers ({state.overlaps.length})</summary>
      <p>Shared time counts once. Edit either entry in Session History or move a duplicate to Deleted records.</p>
      {state.overlaps.map(pair=><fieldset key={pair.map(r=>r.stableId).join(':')}>
        {pair.map(r=><div key={r.stableId}>{r.subject} &middot; {r.origin} &middot; {new Date(r.startTime).toLocaleString()} ({r.durationSeconds}s)
          <button onClick={()=>run(()=>deleteRecord(db,'sessions',r.id))}>Move to deleted records</button>
        </div>)}
      </fieldset>)}
    </details>}
    <h4>Conflicts ({state.conflicts.length})</h4>
    {state.conflicts.map(row => <Resolution key={row.revision || row.id} db={db} row={row} run={run}/>)}
    <h4>Deleted records ({deleted.length})</h4>
    <small>Restore within 30 days. Restore semesters and classes before their records.</small>
    {deleted.map(({entity,row}) => <div key={entity+row.id} style={{padding:'12px 0',borderBottom:'1px solid currentColor'}}>
      <div>{entity} &middot; {row.name || row.subject || row.stableId}</div>
      <div>{row.startTime || row.date} {row.durationSeconds && '('+row.durationSeconds/3600+' h)'}</div>
      <small>{Math.ceil((recoveryDeadline(row)-now)/86400000)} days left </small>
      <button onClick={() => run(() => restoreRecord(db,entity,row.id))}>Restore</button>
    </div>)}
  </section>;
}
