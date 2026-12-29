import Dexie from 'dexie';
import { backupGuest, protectedWrite, readWorkspaceBackup, readPrivateAsset, storePrivateAsset } from './workspaceSecurity';
import { verifyDocument } from './attachments';
import { getActiveWorkspace } from './context';
import { createOutboxOperation } from './outbox';
import { RELATIONS, withStableRelationships } from './syncRelations';

const privateKeys = new Set(['_sync','_expired','__proto__','constructor','prototype']);
const secret=key=>privateKeys.has(key) || /^(?:accessToken|refreshToken|idToken|providerToken|providerRefreshToken|apiKey|authorization|secret|credentials|sessionToken|privateKey|password|token|encryptionKey|workspaceKey|offlineWrap|serviceRoleKey|authSession|filePath|localPath)$/i.test(key.replace(/[-_]/g,''));
export const clean = row => JSON.parse(JSON.stringify(row,(key,value) => secret(key) ? undefined : value));

export const PORTABLE_ENTITIES = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries'];
export const PORTABLE_FORMAT_VERSION = 1;


const readable=['name','subject','semesterId','subjectId','startTime','endTime','durationSeconds','tag','type','date','grade','category','score','totalPoints','notes','deletedAt'];
const header=['entity','stableId','id','payload'];
const display=value=>value!=null && typeof value==='object'?JSON.stringify(value):String(value ?? '');
const validStable=value=>typeof value==='string' && value.length<=200 && !!value.trim() &&
  // Reject control characters in identifiers, including embedded line breaks.
  Array.from(value).every(c=>c.charCodeAt(0)>=32);

function inspect(value,depth=0) {
  if (depth>16 || (typeof value==='number' && !Number.isFinite(value)) ||
      (typeof value==='string' && value.length>1048576)) throw Error('Invalid or oversized field');
  if (!value || typeof value!=='object') return;
  const keys=Object.keys(value);
  if (keys.length>4096) throw Error('Oversized field collection');
  for (const key of keys) {
    if (key.length>512 || ['__proto__','prototype','constructor'].includes(key)) throw Error('Invalid field name');
    inspect(value[key],depth+1);
  }
}

export function validatePortableRow(row) {
  if (!row || typeof row!=='object' || Array.isArray(row)) throw Error('Invalid record');
  inspect(row);
  for (const key of ['id','subjectId','semesterId']) {
    if (row[key]!=null && (!Number.isSafeInteger(row[key]) || row[key]<1)) throw Error('Invalid numeric identifier');
  }
  for (const key of ['stableId','subjectStableId','semesterStableId']) {
    if (row[key]!=null && !validStable(row[key])) throw Error('Invalid stable identifier');
  }
  for (const key of ['name','subject','tag','type','category','date','startTime','endTime','updatedAt','deletedAt']) {
    if (row[key]!=null && typeof row[key]!=='string') throw Error('Invalid '+key);
  }
  for (const key of ['startTime','endTime','updatedAt','deletedAt']) {
    if (row[key]!=null && !Number.isFinite(Date.parse(row[key]))) throw Error('Invalid '+key);
  }
  if (row.startTime && row.endTime && Date.parse(row.endTime)<Date.parse(row.startTime)) throw Error('Invalid time range');
  if (row.archived!=null && typeof row.archived!=='boolean') throw Error('Invalid archived flag');
  if (row.durationSeconds!=null && (!Number.isFinite(row.durationSeconds) || row.durationSeconds<0 ||
      row.durationSeconds>Number.MAX_SAFE_INTEGER)) throw Error('Invalid duration');
  if (row.assignmentTypes!=null && (!Array.isArray(row.assignmentTypes) ||
      row.assignmentTypes.some(name=>typeof name!=='string'))) throw Error('Invalid assignment types');
  for (const key of ['grade','totalPoints','score']) {
    if (row[key]!=null && !['string','number'].includes(typeof row[key])) throw Error('Invalid grade field');
  }
  return clean(row);
}

function validateExport(value) {
  if (!value.entities || typeof value.entities!=='object' || Array.isArray(value.entities) ||
    Object.keys(value.entities).some(k=>!PORTABLE_ENTITIES.includes(k))) throw Error('Invalid workspace tables');
  const entities={};
  for (const name of PORTABLE_ENTITIES) {
    const rows=value.entities[name] ?? [];
    if (!Array.isArray(rows) || rows.length>100000) throw Error('Invalid table size');
    entities[name]=rows.map(validatePortableRow);
  }
  return {format:value.format,version:value.version,exportedAt:value.exportedAt,entities};
}

export async function exportWorkspace(database) {
  const entities = {};
  for (const entity of PORTABLE_ENTITIES) entities[entity] = await database[entity].toArray();
  return { format: 'logit-workspace', version: PORTABLE_FORMAT_VERSION, exportedAt: new Date().toISOString(), entities };
}

export function serializeWorkspace(data, format = 'json') {
  const portable = { format:'logit-workspace', version:1, exportedAt:data.exportedAt, entities: Object.fromEntries(PORTABLE_ENTITIES.map(entity => [entity, (data.entities?.[entity] || []).map(clean)])) };
  if (format === 'json') return JSON.stringify(portable, null, 2);
  if (format !== 'csv') throw new Error('Unsupported export format');
  const rows = [[...header,...readable]];
  for (const entity of PORTABLE_ENTITIES) for (const record of portable.entities[entity]) rows.push([entity, record.stableId || '', record.id ?? '', JSON.stringify(record),...readable.map(key=>display(record[key]))]);
  return rows.map(row => row.map(csvEscape).join(',')).join('\n');
}

function csvEscape(value) {
  const raw = String(value ?? '');
  const text = /^\s*[=+@-]/.test(raw) ? "'"+raw : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function parseWorkspace(text, format = 'json') {
  if (typeof text!=='string' || text.length > 32*1024*1024) throw new Error('Invalid or oversized file');
  text=text.replace(/^\uFEFF/,'');
  if (format === 'json') {
    const value = JSON.parse(text);
    if (value?.format !== 'logit-workspace' || value.version !== PORTABLE_FORMAT_VERSION) throw new Error('Unsupported Logit workspace export');
    return validateExport(value);
  }
  if (format !== 'csv') throw new Error('Unsupported import');
  const entities=Object.fromEntries(PORTABLE_ENTITIES.map(name=>[name,[]]));
  let row=[],field='',quoted=false,closed=false,header=false;
  for (let i=0;i<=text.length;i++) {
    const c=text[i] ?? '\n';
    if (quoted) {
      if (c==='"' && text[i+1]==='"') {field+='"';i++;}
      else if (c==='"') {quoted=false;closed=true;}
      else field+=c;
    } else if (c===',' || c==='\n' || c==='\r') {
      row.push(field);field='';closed=false;
      if (c===',') continue;
      if (c==='\r' && text[i+1]==='\n') i++;
      if (row.length===1 && row[0]==='') {row=[];continue;}
      if (row.length!==4 && row.length!==4+readable.length) throw new Error('Invalid CSV columns');
      if (!header) {
        if (row.join(',')!==['entity','stableId','id','payload',...(row.length>4?readable:[])].join(',')) throw new Error('Invalid CSV header');
        header=row.length;
      } else {
        const [entity,stable,id,json]=row;
        if (!PORTABLE_ENTITIES.includes(entity)) throw new Error('Invalid table');
        const data=JSON.parse(json);
        const cell=value => String(value ?? '').replace(/^(?=\s*[=+@-])/,"'");
        if (!data || cell(data.stableId)!==stable || cell(data.id)!==id) throw new Error('CSV identifiers disagree');
        const fields=row;
        if (fields.length!==header || (header>4 && readable.some((key,i)=>fields[i+4]!==cell(display(data[key])))))
          throw new Error('CSV display fields disagree with the record payload');
        entities[entity].push(validatePortableRow(data));
        if (entities[entity].length>100000) throw Error('Invalid table size');
      }
      row=[];
    } else if (c==='"' && !field && !closed) quoted=true;
    else if (c==='"' || closed) throw new Error('Invalid quoting');
    else field+=c;
  }
  if (quoted || !header) throw new Error('Truncated CSV');
  return {format:'logit-workspace',version:1,entities};
}

// Only trusted local backup slots can supply media. Ordinary imports never
// receive a path into the private vault.
const restorable=id=>/^(?:portrait$|document:.+|edition:.+|preferred:.+)$/.test(id);
export async function restoreBackup(database,preview) {
  return protectedWrite(database,[],async()=>{
    const fresh=await inspectBackup(database,preview.slot);
    if (fresh.created!==preview.created || fresh.account!==preview.account) throw Error('Backup changed. Preview again.');
    const result=await mergeWorkspace(database,fresh.data);
    result.media=0;
    for (const [id,value] of Object.entries(fresh.data.assets || {})) {
      if (!restorable(id)) throw Error('Unsupported backup item');
      if (await database.workspaceVault.get('asset:'+id)) continue;
      await storePrivateAsset(database,id,value);
      if (id.startsWith('document:')) await Dexie.waitFor(verifyDocument(id.slice(9),value));
      result.media++;
    }
    if (fresh.data.gifs) {
      const settings=await readPrivateAsset(database,'preferences') || {};
      for (const key of ['studyTrackerLeftGif','studyTrackerRightGif']) {
        if (settings[key]!=null || !fresh.data.gifs[key]) continue;
        settings[key]=fresh.data.gifs[key];
        result.media++;
      }
      if (result.media) await storePrivateAsset(database,'preferences',settings);
    }
    return result;
  });
}

export function saveManualBackup(database) {
  return protectedWrite(database,[],async ()=>{
    const copy=await exportWorkspace(database);
    copy.assets={};
    for (const key of await database.workspaceVault.toCollection().primaryKeys()) {
      if (!key.startsWith('asset:') || !restorable(key.slice(6))) continue;
      const value=await readPrivateAsset(database,key.slice(6));
      if (key.startsWith('asset:document:')) await Dexie.waitFor(verifyDocument(key.slice(15),value));
      copy.assets[key.slice(6)]=value;
    }
    const preferences=await readPrivateAsset(database,'preferences');
    copy.gifs={};
    for (const key of ['studyTrackerLeftGif','studyTrackerRightGif'])
      if (preferences?.[key]) copy.gifs[key]=preferences[key];
    await backupGuest(database,copy,'manual-backup');
  });
}

export async function inspectBackup(database,id) {
  const data=await readWorkspaceBackup(database,id);
  if (data.version!==1 || !['logit-workspace','logit-pre-migration-backup'].includes(data.format))
    throw new Error('Unsupported backup');
  const records=PORTABLE_ENTITIES.reduce((count,name)=>count+data.entities[name].length,0);
  const media=Object.keys(data.assets || {}).length+Object.keys(data.gifs || {}).length;
  return {slot:id,account:database.__logitWorkspaceAccountId,media,data:{...data,format:'logit-workspace'},records,created:data.exportedAt || data.createdAt};
}

export async function mergeWorkspace(database, data, {preview=false, development=null}={}) {
  if (data?.format !== 'logit-workspace' || data.version !== 1 || !data.entities) throw new Error('Invalid workspace data');
  const workspace = getActiveWorkspace();
  const result = { inserted:0, skippedDuplicates:0, review:0 };
  if (development) result.reasons={};
  const tables = [...PORTABLE_ENTITIES.map(name => database[name]),database.workspaceMeta,database.syncOutbox,database.workspaceVault];
  const sources = {};
  for (const name of PORTABLE_ENTITIES) {
    sources[name] = data.entities[name] ?? [];
    if (!Array.isArray(sources[name]) || sources[name].length > 100000) throw new Error('Invalid import table');
  }
  const run=async () => {
    if (development && (workspace.accountId || null)!==(database.__logitWorkspaceAccountId || null)) throw Error('Workspace changed');
    if (development && !preview) await development.backup(database);
    else if (!preview && database.__logitWorkspaceAccountId) await backupGuest(database,await exportWorkspace(database),'before-merge');
    const resolved = {};
    const parents = {};
    for (const entity of PORTABLE_ENTITIES) {
      resolved[entity]=new Map();
      parents[entity]=new Map();
      const identities=new Set();
      const ambiguous=new Set();
      const candidates=new Set();
      if (development) {
        for (const local of await database[entity].toArray()) {
          candidates.add(development.candidateKey(entity,local));
        }
      }
      for (const item of sources[entity]) {
        parents[entity].set(item.id,parents[entity].has(item.id) ? null : item.stableId);
        if (identities.has(item.stableId)) ambiguous.add(item.stableId);
        identities.add(item.stableId);
      }
      for (const source of sources[entity]) {
        if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Invalid import row');
        const row = clean(source);
        const stable = row.stableId;
        const existing = typeof stable === 'string' && stable ? await database[entity].where('stableId').equals(stable).first() : null;
        let reason = '';
        if (!stable || typeof stable !== 'string' || stable.length > 200 || /^\w+:\d+$/.test(stable)) reason = 'Uncertain identity';
        if (ambiguous.has(stable)) reason='Ambiguous identity';
        if (existing && !reason && !development) { result.skippedDuplicates++; continue; }
        if (development) reason=development.problem(entity,row) || reason;
        if (development && !existing && !reason && /^dev-[a-f0-9]{64}-/.test(stable) &&
            candidates.has(development.candidateKey(entity,row))) reason='Possible legacy duplicate';
        if (entity === 'sessions' && (!Number.isFinite(row.durationSeconds) || row.durationSeconds < 0 || !Number.isFinite(Date.parse(row.startTime)))) reason = 'Invalid study session';
        if (row.deletedAt) reason = 'Historical deletion';
        for (const {field,stableField,parent} of RELATIONS[entity] || []) {
          if (row[field] == null && !row[stableField]) continue;
          const numericKey=parents[parent].get(row[field]);
          const key = row[stableField] || numericKey;
          if (development && row[field]!=null && numericKey!==key) { reason='Conflicting '+parent; break; }
          const match = typeof key === 'string' && key && (resolved[parent].get(key) ||
            (!development && await database[parent].where('stableId').equals(key).first()));
          if (!match || match.deletedAt || /^\w+:\d+$/.test(key)) { reason = 'Missing or ambiguous '+parent; break; }
          row[field] = match.id;
          delete row[stableField];
        }
        if (existing && development && !reason) {
          if (existing.deletedAt || !development.matches(existing,row)) reason='Existing identity differs or was deleted';
          else {
            resolved[entity].set(stable,existing);
            result.skippedDuplicates++;
            continue;
          }
        }
        if (reason) {
          if (development) result.reasons[reason]=(result.reasons[reason] || 0)+1;
          if (preview) { result.review++; continue; }
          const digest = await importReviewId(entity,source);
          if (!await database.workspaceMeta.get('review:'+digest))
            await database.workspaceMeta.put({workspaceId:'review:'+digest,entity,source:clean(source),reason});
          result.review++;
          continue;
        }
        delete row.id;
        row.deletedAt = null;
        row.id = preview ? -(result.inserted+1) : await database[entity].add(row);
        resolved[entity].set(stable,row);
        if (preview) { result.inserted++; continue; }
        if (development && !development.matches(await database[entity].get(row.id),row)) throw Error('Record verification failed');
        if (workspace?.accountId) await database.syncOutbox.add(createOutboxOperation({
          workspaceId:workspace.workspaceId,entity,recordId:stable,payload:await withStableRelationships(database,entity,row)
        }));
        result.inserted++;
      }
    }
    if (development && !preview) await development.finish(database,result);
    return result;
  };
  return preview ? database.transaction('r',tables,run) : protectedWrite(database,tables,run);
}

function importReviewId(entity,source) {
  const data = new TextEncoder().encode(JSON.stringify([entity,clean(source)]));
  return Dexie.waitFor(window.crypto.subtle.digest('SHA-256',data)).then(bytes => Array.from(new Uint8Array(bytes)).join('-'));
}
