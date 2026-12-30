import {findLegacySessionSubjectId} from '../classOperations';
import {clean,exportWorkspace,mergeWorkspace,PORTABLE_ENTITIES,validatePortableRow} from './portability';
import {backupGuest,protectedWrite,readPrivateAsset,readWorkspaceBackup,storePrivateAsset} from './workspaceSecurity';

const slot='development-backup';
const pending='development-preferences';
const guestSettings=keys=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)]));
const validId=id=>Number.isSafeInteger(id) && id>0;
const legacy=id=>!id || /^\w+:\d+$/.test(id);
const canonical=value=>JSON.stringify(value,(_,item)=>item && typeof item==='object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])) : item);

export function preferences(settings={}) {
  const values={};
  for (const [key,value] of Object.entries(settings)) {
    if (typeof value!=='string') continue;
    if (/^studyTracker(Color|Accent|Bg|Text|GoalColor)$/.test(key) && /^#[0-9a-f]{6}$/i.test(value)) values[key]=value;
    if (/^studyTracker(DailyGoal|GifSize|GifSpacing)$/.test(key) && /^\d{1,4}(\.\d+)?$/.test(value)) values[key]=value;
    if (/^studyTracker(Left|Right)Gif$/.test(key) && /^data:image\/gif;base64,R0lGOD[0-9a-z+/]+=*$/i.test(value)
      && value.length<8*1024*1024 && atob(value.split(',')[1]).startsWith('GIF8')) values[key]=value;
  }
  return values;
}

function matches(current,row) {
  const normalize=item=>{
    const copy=clean(item);
    for (const key of ['id','updatedAt','deletedAt','_sync']) delete copy[key];
    return canonical(copy);
  };
  return normalize(current)===normalize(row);
}

// Equivalent legacy payloads from different source roots are evidence for
// review only. Neither a content fingerprint nor a local numeric ID proves identity.
export function candidateKey(entity,item) {
  const copy=clean(item);
  for (const key of ['id','stableId','updatedAt','deletedAt','_sync','semesterId','semesterStableId','subjectId','subjectStableId'])
    delete copy[key];
  if (entity==='sessions') return canonical([item.startTime,item.durationSeconds,item.subject]);
  return canonical(copy);
}

function problem(entity,row) {
  if (!validId(row.id)) return 'Invalid source identifier';
  if (entity==='subjects' && row.semesterId==null && !row.semesterStableId) return 'Missing semester';
  if (entity==='sessions' && row.semesterId==null && !row.semesterStableId) return 'Missing semester';
  if (['sessions','assessments','gradeEntries'].includes(entity) && row.subjectId==null && !row.subjectStableId)
    return 'Missing or ambiguous subject';
  return '';
}

export async function previewDevelopment(database,source) {
  const entities={};
  const counts={};
  for (const name of PORTABLE_ENTITIES) {
    const rows=source.entities?.[name];
    if (!Array.isArray(rows) || rows.length>100000) throw Error('Invalid Logit table');
    counts[name]=rows.length;
    entities[name]=rows.map(item=>{
      if (!item || typeof item!=='object' || Array.isArray(item)) throw Error('Invalid Logit record');
      const row=validatePortableRow(item);
      if (legacy(row.stableId) && source.namespace && validId(row.id)) {
        row.stableId='dev-'+source.namespace+'-'+name+'-'+row.id;
      }
      if (name==='sessions' && row.subjectId==null && !row.subjectStableId && typeof row.subject==='string')
        row.subjectId=findLegacySessionSubjectId(entities.subjects,row);
      return row;
    });
  }
  const seconds=entities.sessions.reduce((n,r)=>n+(!r.deletedAt && Number.isFinite(r.durationSeconds) && r.durationSeconds>0 ? r.durationSeconds : 0),0);
  const data={format:'logit-workspace',version:1,entities};
  const settings=preferences(source.settings);
  const outcome=await mergeWorkspace(database,data,{preview:true,development:{matches,problem,candidateKey}});
  return {data,settings,counts,seconds,outcome,ignored:Object.keys(source.settings || {}).length-Object.keys(settings).length};
}

export async function importDevelopment(db,plan,applySettings) {
  const values=applySettings ? plan.settings : {};
  const keys=Object.keys(values);
  const existing=await exportWorkspace(db);
  await window.logitDesktop.developmentSpace(new Blob([JSON.stringify([existing,plan])]).size);
  const development={
    matches,problem,candidateKey,
    async backup(database) {
      if (await database.workspaceMeta.get(pending)) throw Error('Restart to finish applying preferences first');
      const copy=await exportWorkspace(database);
      if (database.__logitWorkspaceAccountId) {
        copy.preferences=await readPrivateAsset(database,'preferences') || {};
        await backupGuest(database,copy,slot);
      } else {
        copy.preferences=guestSettings(keys);
        copy.metadata=await database.workspaceMeta.toArray();
        await database.workspaceVault.put({id:slot,copy});
        if (canonical((await database.workspaceVault.get(slot)).copy)!==canonical(copy)) throw Error('Guest backup verification failed');
      }
    },
    async finish(database,result) {
      if (canonical(result)!==canonical(plan.outcome)) throw Error('Destination changed. Preview again.');
      if (keys.length) {
        if (database.__logitWorkspaceAccountId) {
          const old=await readPrivateAsset(database,'preferences');
          await storePrivateAsset(database,'preferences',{...old,...values});
        } else await database.workspaceMeta.put({workspaceId:pending,values});
      }
    }
  };
  return mergeWorkspace(db,plan.data,{development});
}

export async function resumeGuestPreferences(db) {
  const row=await db.workspaceMeta.get(pending);
  if (!row) return;
  for (const [key,value] of Object.entries(row.values)) {
    if (!/^studyTracker(Color|Accent|Bg|Text|GoalColor|DailyGoal|LeftGif|RightGif|GifSize|GifSpacing)$/.test(key)) throw Error('Invalid preference');
    if (value===null) localStorage.removeItem(key);
    else localStorage.setItem(key,value);
    if (localStorage.getItem(key)!==value) throw Error('Preference verification failed');
  }
  await db.workspaceMeta.delete(pending);
}

export async function restoreDevelopment(db) {
  if (db.__logitWorkspaceAccountId) {
    const copy=await readWorkspaceBackup(db,slot);
    return protectedWrite(db,[],async()=>{
      const result=await mergeWorkspace(db,copy);
      await storePrivateAsset(db,'preferences',copy.preferences);
      return result;
    });
  }
  return db.transaction('rw',db.workspaceVault,db.workspaceMeta,...PORTABLE_ENTITIES.map(k=>db[k]),async()=>{
    const copy=(await db.workspaceVault.get(slot))?.copy;
    if (!copy) throw Error('No development backup');
    for (const entity of PORTABLE_ENTITIES) {
      await db[entity].clear();
      await db[entity].bulkAdd(copy.entities[entity]);
    }
    await db.workspaceMeta.clear();
    await db.workspaceMeta.bulkAdd(copy.metadata);
    await db.workspaceMeta.put({workspaceId:pending,values:copy.preferences});
  });
}
