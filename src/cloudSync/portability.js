import Dexie from 'dexie';
import { backupGuest, protectedWrite, readWorkspaceBackup } from './workspaceSecurity';
import { getActiveWorkspace } from './context';
import { createOutboxOperation } from './outbox';
import { RELATIONS, withStableRelationships } from './syncRelations';

const privateKeys = new Set(['_sync','_expired','__proto__','constructor','prototype','access_token','refresh_token','password','token','encryptionKey']);
export const clean = row => JSON.parse(JSON.stringify(row,(key,value) => privateKeys.has(key) || /^(?:accessToken|refreshToken|apiKey|authorization|secret|credentials|sessionToken|privateKey)$/i.test(key) ? undefined : value));

export const PORTABLE_ENTITIES = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries'];
export const PORTABLE_FORMAT_VERSION = 1;

export async function exportWorkspace(database) {
  const entities = {};
  for (const entity of PORTABLE_ENTITIES) entities[entity] = await database[entity].toArray();
  return { format: 'logit-workspace', version: PORTABLE_FORMAT_VERSION, exportedAt: new Date().toISOString(), entities };
}

export function serializeWorkspace(data, format = 'json') {
  const portable = { format:'logit-workspace', version:1, exportedAt:data.exportedAt, entities: Object.fromEntries(PORTABLE_ENTITIES.map(entity => [entity, (data.entities?.[entity] || []).map(clean)])) };
  if (format === 'json') return JSON.stringify(portable, null, 2);
  if (format !== 'csv') throw new Error('Unsupported export format');
  const rows = [['entity', 'stableId', 'id', 'payload']];
  for (const entity of PORTABLE_ENTITIES) for (const record of portable.entities[entity]) rows.push([entity, record.stableId || '', record.id ?? '', JSON.stringify(record)]);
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
    return value;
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
      if (row.length!==4) throw new Error('Invalid CSV columns');
      if (!header) {
        if (row.join(',')!=='entity,stableId,id,payload') throw new Error('Invalid CSV header');
        header=true;
      } else {
        const [entity,stable,id,json]=row;
        if (!PORTABLE_ENTITIES.includes(entity)) throw new Error('Invalid table');
        const data=JSON.parse(json);
        const cell=value => String(value ?? '').replace(/^(?=\s*[=+@-])/,"'");
        if (!data || cell(data.stableId)!==stable || cell(data.id)!==id) throw new Error('CSV identifiers disagree');
        entities[entity].push(data);
      }
      row=[];
    } else if (c==='"' && !field && !closed) quoted=true;
    else if (c==='"' || closed) throw new Error('Invalid quoting');
    else field+=c;
  }
  if (quoted || !header) throw new Error('Truncated CSV');
  return {format:'logit-workspace',version:1,entities};
}

export function saveManualBackup(database) {
  return protectedWrite(database,[],async ()=>{
    await backupGuest(database,await exportWorkspace(database),'manual-backup');
  });
}

export async function inspectBackup(database,id) {
  const data=await readWorkspaceBackup(database,id);
  if (data.version!==1 || !['logit-workspace','logit-pre-migration-backup'].includes(data.format))
    throw new Error('Unsupported backup');
  const records=PORTABLE_ENTITIES.reduce((count,name)=>count+data.entities[name].length,0);
  return {data:{...data,format:'logit-workspace'},records,created:data.exportedAt || data.createdAt};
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
