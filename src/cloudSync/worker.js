import { createSupabaseClient } from './supabaseClient';
import { markOperationFailed } from './outbox';
import { resolveStableRelationships } from './syncRelations';
import { persistWorkspaceSnapshot } from './workspaceSecurity';

const ENTITIES = new Set(['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries']);

async function recordOpenConflict(database, conflict) {
  const existing = await database.syncConflicts
    .where('recordId').equals(conflict.recordId)
    .filter(row => row.workspaceId === conflict.workspaceId && row.entity === conflict.entity && row.status === 'open')
    .first();
  if (existing) {
    await database.syncConflicts.update(existing.id, {
      localPayload: conflict.localPayload,
      remotePayload: conflict.remotePayload,
      serverVersion: conflict.serverVersion,
      updatedAt: new Date().toISOString()
    });
    return existing.id;
  }
  return database.syncConflicts.add(conflict);
}

export async function pushPending(database, session, client = createSupabaseClient()) {
  if (!client || !session) return { pushed: 0 };
  const pending = await database.syncOutbox.where('status').anyOf('pending', 'retry').sortBy('createdAt');
  let pushed = 0;
  for (const operation of pending) {
    try {
      const result = await client.applyMutation(session, operation);
      const outcome = Array.isArray(result) ? result[0] : result;
      if (outcome?.accepted === false) {
        await recordOpenConflict(database, { workspaceId: operation.workspaceId, entity: operation.entity, recordId: operation.recordId, localPayload: operation.payload, serverVersion: outcome.record_version, status: 'open', createdAt: new Date().toISOString() });
        await database.syncOutbox.update(operation.operationId, { status: 'conflict', updatedAt: new Date().toISOString() });
        continue;
      }
      await database.syncOutbox.update(operation.operationId, { status: 'complete', serverRevision: outcome?.journal_revision || null, updatedAt: new Date().toISOString() });
      pushed += 1;
    } catch (error) {
      await database.syncOutbox.update(operation.operationId, markOperationFailed(operation));
      throw error;
    }
  }
  return { pushed };
}

export async function pullChanges(database, session, client = createSupabaseClient()) {
  if (!client || !session) return { pulled: 0 };
  const workspaceId = session.workspaceId;
  const checkpoint = await database.syncCheckpoints.get(workspaceId) || { workspaceId, cursor: null, bootstrapComplete: false };
  if (!workspaceId) throw new Error('Sync session is missing workspaceId');
  let pulled = 0;
  let pages = 0;
  do {
    const journal = await client.pullJournal(session, checkpoint.cursor, 100);
    if (!journal?.length) break;
    let pagePulled = 0;
    await database.transaction('rw', database.semesters, database.subjects, database.sessions, database.assessments, database.gradeEntries, database.syncCheckpoints, database.syncOutbox, database.syncConflicts, async () => {
      for (const change of journal) {
        // The cursor advances for every journal row, including unsupported or
        // already-purged records. Otherwise one bad row pins every later sync.
        checkpoint.cursor = change.revision;
        if (!ENTITIES.has(change.entity)) continue;
        const remote = await client.getRecord(session, change.entity, change.record_id);
        if (!remote) continue;
        const payload = await resolveStableRelationships(database, change.entity, { ...remote.payload, stableId: change.record_id, updatedAt: remote.updated_at, deletedAt: remote.deleted_at });
        const table = database[change.entity];
        const local = await table.where('stableId').equals(change.record_id).first();
        const pending = await database.syncOutbox.where('recordId').equals(change.record_id).toArray();
        const unresolved = pending.find(operation => operation.status === 'pending' || operation.status === 'retry');
        if (unresolved) {
          await recordOpenConflict(database, {
            workspaceId,
            entity: change.entity,
            recordId: change.record_id,
            localPayload: unresolved.payload,
            remotePayload: payload,
            serverVersion: change.version || remote.version || null,
            status: 'open',
            createdAt: new Date().toISOString()
          });
          continue;
        }
        if (local) await table.update(local.id, payload);
        else await table.add(payload);
        pagePulled += 1;
      }
      checkpoint.bootstrapComplete = true;
      checkpoint.updatedAt = new Date().toISOString();
      await database.syncCheckpoints.put(checkpoint);
    });
    pulled += pagePulled;
    pages += 1;
    if (journal.length < 100) break;
  } while (pages < 1000);
  return { pulled, cursor: checkpoint.cursor };
}

export async function synchronize(database, session, client) {
  const pushed = await pushPending(database, session, client);
  const pulled = await pullChanges(database, session, client);
  await persistWorkspaceSnapshot(database);
  return { ...pushed, ...pulled };
}
