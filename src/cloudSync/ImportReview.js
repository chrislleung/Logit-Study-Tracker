import React,{useEffect,useState} from 'react';
import {liveQuery} from 'dexie';
import {protectedWrite} from './workspaceSecurity';
import {addRecord} from './persistence';
import {PORTABLE_ENTITIES} from './portability';
import {RELATIONS} from './syncRelations';

async function decide(db,item,parents,keep) {
  const tables=PORTABLE_ENTITIES.map(name=>db[name]);
  await protectedWrite(db,[...tables,db.workspaceMeta],async()=>{
    const saved=await db.workspaceMeta.get(item.workspaceId);
    if (!saved || saved.decision) throw Error('Review already completed');
    const {entity,source}=saved;
    if (!keep) {
      if (source.deletedAt || !PORTABLE_ENTITIES.includes(entity)) throw Error('Historical deletion cannot be imported');
      const row={...source,stableId:window.crypto.randomUUID()};
      delete row.id;
      if (entity==='sessions' && (!Number.isFinite(row.durationSeconds) || row.durationSeconds<0 ||
        !Number.isFinite(Date.parse(row.startTime)))) throw Error('Invalid session. Keep the source for review.');
      for (const {parent,field,stableField} of RELATIONS[entity] || []) {
        const target=await db[parent].get(Number(parents[field]));
        if (!target || target.deletedAt) throw Error('Choose an active parent');
        row[field]=target.id;
        if (entity==='sessions' && field==='subjectId') {
          if (target.semesterId!==row.semesterId) throw Error('Class belongs to another semester');
          row.subject=target.name;
        }
        delete row[stableField];
      }
      await addRecord(db,entity,row);
      saved.importedAs=row.stableId;
    }
    await db.workspaceMeta.put({...saved,decision:keep?'retained':'separate',decidedAt:new Date().toISOString()});
  });
}

function ReviewItem({db,item,options}) {
  const [parents,setParents]=useState({});
  const [error,setError]=useState('');
  const relations=RELATIONS[item.entity] || [];
  const resolve=keep=>decide(db,item,parents,keep).catch(e=>setError(e.message));
  return <fieldset style={{minWidth:0,marginBottom:10}}>
    <legend>{item.entity} · {item.reason}</legend>
    <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:140,overflow:'auto'}}>{JSON.stringify(item.source,null,2)}</pre>
    {!item.source.deletedAt && <>
      {relations.map(({field,parent})=><label key={field}>Link {parent}
        <select value={parents[field] || ''} onChange={e=>setParents({...parents,[field]:e.target.value})}>
          <option value="">Select parent</option>
          {options[parent].filter(p=>!p.deletedAt && (!p.semesterId || !parents.semesterId ||
            p.semesterId===Number(parents.semesterId))).map(p=><option key={p.id} value={p.id}>{p.name} (#{p.id})</option>)}
        </select>
      </label>)}
      <button disabled={relations.some(r=>!parents[r.field])} onClick={()=>resolve(false)}>Import as separate record</button>
    </>}
    <button onClick={()=>resolve(true)}>Keep in archive only</button>
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

export default function ImportReview({db}) {
  const [data,setData]=useState(null);
  useEffect(()=>{
    const sub=liveQuery(async()=>{
      const items=await db.workspaceMeta.where('workspaceId').startsWith('review:').toArray();
      if (!items.length) return null;
      return {items,semesters:await db.semesters.toArray(),subjects:await db.subjects.toArray()};
    }).subscribe(setData);
    return ()=>sub.unsubscribe();
  },[db]);
  if (!data) return null;
  const active=data.items.filter(i=>!i.decision);
  const archived=data.items.filter(i=>i.decision);
  return <details><summary>Import review ({active.length})</summary>
    <p>Importing separately creates a new identity. Archived originals stay on this device.</p>
    {active.map(item=><ReviewItem key={item.workspaceId} db={db} options={data} item={item}/>)}
    {!!archived.length && <details><summary>Reviewed records ({archived.length})</summary>
      {archived.map(i=><div key={i.workspaceId}>
        {i.entity} · {i.decision} · {JSON.stringify(i.source)}
        {i.decision==='retained' && <button onClick={()=>protectedWrite(db,[db.workspaceMeta],async()=>{
          const row=await db.workspaceMeta.get(i.workspaceId);
          if (row?.decision==='retained') await db.workspaceMeta.update(i.workspaceId,{decision:null});
        })}>Reopen review</button>}
      </div>)}
    </details>}
  </details>;
}
