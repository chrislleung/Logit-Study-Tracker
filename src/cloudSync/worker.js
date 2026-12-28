import { createSupabaseClient } from './supabaseClient';
import { markOperationFailed, createOutboxOperation } from './outbox';
import { resolveStableRelationships, withStableRelationships } from './syncRelations';
import { protectedWrite } from './workspaceSecurity';
import { academic, syncTables, resolveRecord } from './conflicts';
import { createStableId } from './ids';

const queued = op => ['pending','retry'].includes(op.status);
const write = (db, fn) => protectedWrite(db, syncTables(db), fn);
const operations = async (db, entity, id) => (await db.syncOutbox.where('recordId').equals(id).toArray())
  .filter(op => (!op.entity || op.entity === entity) && (queued(op) || op.status === 'conflict'))
  .sort((a,b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

async function reconcile(db, workspaceId, entity, recordId, remote, rejected = false) {
  const table = db[entity];
  const local = await table.where('stableId').equals(recordId).first();
  const pending = await operations(db,entity,recordId);
  if (local?._sync?.version > remote.version || (local?._sync?.version === remote.version && !pending.length && local.deletedAt === remote.deleted_at)) return false;
  const payload = await resolveStableRelationships(db,entity,{ ...remote.payload, stableId:recordId,
    updatedAt:remote.updated_at, deletedAt:remote.deleted_at || null });
  delete payload._sync;
  const shadow = { version:remote.version, payload };
  // A matching-version restore rejected by the server has crossed its deadline,
  // even if this device clock is behind and cron has not yet stripped content.
  const expired = remote.deleted_at && (!Object.keys(remote.payload).length ||
    (rejected && pending.some(op => op.type === 'restore' && op.baseVersion === remote.version)));
  const open = await db.syncConflicts.where('recordId').equals(recordId)
    .filter(c => c.entity === entity && c.workspaceId === workspaceId && c.status === 'open').first();
  // Re-reading the version already seen on push must not reset an in-progress choice.
  if (open?.serverVersion === remote.version && open?.revision && !expired &&
      pending.every(op => op.status === 'conflict')) return false;
  if (pending.length && !expired) {
    const first = pending[0];
    if (first.baseVersion === remote.version && !open && (!payload.deletedAt || first.type === 'restore')) return false;
    const base = open?.basePayload || first.basePayload || {};
    const { merged, conflicts } = resolveRecord(base, local, payload);
    if (conflicts.length || open || !first.basePayload) {
      const fields = conflicts.length ? conflicts : Object.keys(local || {}).filter(k =>
        !['id','stableId','_sync','updatedAt'].includes(k) && local[k] !== payload[k])
        .map(field => ({field,local:local[field],remote:payload[field]}));
      const conflict = { workspaceId,entity,recordId,localPayload:local,remotePayload:payload,basePayload:base,
        fields,serverVersion:remote.version,status:'open',revision:createStableId(),updatedAt:new Date().toISOString() };
      if (open) await db.syncConflicts.update(open.id,conflict);
      else await db.syncConflicts.add({ ...conflict, createdAt:conflict.updatedAt });
      for (const op of pending) await db.syncOutbox.update(op.operationId,{status:'conflict'});
      return false;
    }
    for (const op of pending) await db.syncOutbox.update(op.operationId,{status:'superseded'});
    if (!payload.deletedAt) {
      const row = { ...merged, id:local.id, _sync:shadow };
      await table.put(row);
      await db.syncOutbox.add(createOutboxOperation({ workspaceId,entity,recordId,
        payload:await withStableRelationships(db,entity,row) }));
      return true;
    }
  }
  if (expired) {
    const history = await db.syncOutbox.where('recordId').equals(recordId).toArray();
    for (const op of history.filter(item => item.entity === entity)) {
      // Keep outstanding edits available for review, never re-upload them automatically.
      if (queued(op) || op.status === 'conflict') await db.syncOutbox.update(op.operationId,{status:'expired'});
      else await db.syncOutbox.update(op.operationId,{payload:{},basePayload:null});
    }
    if (open) await db.syncConflicts.update(open.id,{status:'expired'});
    const marker = {stableId:recordId,deletedAt:remote.deleted_at,updatedAt:remote.updated_at,_expired:true};
    const row = {...marker,_sync:{version:remote.version,payload:marker}};
    if (local) await table.put({...row,id:local.id});
    else await table.add(row);
    return true;
  }
  const row = { ...payload, _sync:shadow };
  if (local) await table.put({ ...row,id:local.id });
  else await table.add(row);
  return true;
}

export async function pushPending(db, session, client = createSupabaseClient()) {
  if (!client || !session) return { pushed:0 };
  const pending = await db.syncOutbox.where('status').anyOf('pending','retry').sortBy('createdAt');
  let pushed = 0;
  for (const item of pending) {
    const op = await db.syncOutbox.get(item.operationId);
    if (!queued(op)) continue;
    const { workspaceId,entity,recordId,operationId } = op;
    if (workspaceId !== session.workspaceId) throw new Error('Wrong workspace');
    try {
      const result = await client.applyMutation(session,op);
      const outcome = Array.isArray(result) ? result[0] : result;
      if (!outcome?.accepted) {
        const remote = await client.getRecord(session,entity,recordId);
        if (!remote) throw new Error('Missing remote record');
        await write(db, () => reconcile(db,workspaceId,entity,recordId,remote,true));
        continue;
      }
      await write(db,async () => {
        const table = db[entity];
        const local = await table.where('stableId').equals(recordId).first();
        const payload = await resolveStableRelationships(db,entity,op.payload);
        const version = outcome.record_version;
        await db.syncOutbox.update(operationId,{status:'complete',serverRevision:outcome.journal_revision});
        if (local) await table.update(local.id,{ _sync:{version,payload} });
        // Advance only subsequent edits made on this device.
        for (const next of await operations(db,entity,recordId)) {
          if (queued(next)) await db.syncOutbox.update(next.operationId,{baseVersion:version,basePayload:payload});
        }
      });
      pushed++;
    } catch (error) {
      if (!db.__logitWorkspaceLocked) await write(db,()=>db.syncOutbox.update(operationId,markOperationFailed(op)));
      throw error;
    }
  }
  return { pushed };
}

export async function pullChanges(db,session,client = createSupabaseClient()) {
  if (!client || !session) return { pulled:0 };
  const { workspaceId } = session;
  if (!workspaceId) throw new Error('Missing workspace');
  const checkpoint = await db.syncCheckpoints.get(workspaceId) || { workspaceId,cursor:null };
  let pulled = 0;
  for (let page=0; page<1000; page++) {
    const journal = await client.pullJournal(session,checkpoint.cursor,100);
    if (!journal?.length) break;
    // Fetch outside IndexedDB. Network waits can auto-commit a Dexie transaction.
    const changes = [];
    for (const {entity,record_id:id} of journal) {
      if (!academic.includes(entity)) continue;
      const remote = await client.getRecord(session,entity,id);
      if (remote) changes.push({entity,id,remote});
    }
    pulled += await write(db,async () => {
      let applied = 0;
      for (const {entity,id,remote} of changes) {
        if (await reconcile(db,workspaceId,entity,id,remote)) applied++;
      }
      checkpoint.cursor = journal.at(-1).revision;
      await db.syncCheckpoints.put({ ...checkpoint,bootstrapComplete:true,updatedAt:new Date().toISOString() });
      return applied;
    });
    if (journal.length < 100) break;
  }
  return { pulled,cursor:checkpoint.cursor };
}

export async function synchronize(db,session,client) {
  const pushed = await pushPending(db,session,client);
  const pulled = await pullChanges(db,session,client);
  return { ...pushed,...pulled };
}
