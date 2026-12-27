import { createSupabaseClient } from './supabaseClient';
import { markOperationFailed } from './outbox';

const ENTITIES = new Set(['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries']);

export async function pushPending(database, session, client = createSupabaseClient()) {
  if (!client || !session) return { pushed: 0 };
  const pending = await database.syncOutbox.where('status').anyOf('pending', 'retry').sortBy('createdAt');
  let pushed = 0;
  for (const operation of pending) {
    try {
      const result = await client.applyMutation(session, operation);
      await database.syncOutbox.update(operation.operationId, { status: 'complete', serverRevision: result?.journal_revision || null, updatedAt: new Date().toISOString() });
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
  const journal = await client.pullJournal(session, checkpoint.cursor);
  let pulled = 0;
  await database.transaction('rw', database.semesters, database.subjects, database.sessions, database.assessments, database.gradeEntries, database.syncCheckpoints, async () => {
    for (const change of journal || []) {
      if (!ENTITIES.has(change.entity)) continue;
      const remote = await client.getRecord(session, change.entity, change.record_id);
      if (!remote) continue;
      const payload = { ...remote.payload, stableId: change.record_id, updatedAt: remote.updated_at, deletedAt: remote.deleted_at };
      const table = database[change.entity];
      const local = await table.where('stableId').equals(change.record_id).first();
      if (local) await table.update(local.id, payload);
      else await table.add(payload);
      pulled += 1;
      checkpoint.cursor = change.revision;
    }
    checkpoint.bootstrapComplete = true;
    checkpoint.updatedAt = new Date().toISOString();
    await database.syncCheckpoints.put(checkpoint);
  });
  return { pulled, cursor: checkpoint.cursor };
}

export async function synchronize(database, session, client) {
  const pushed = await pushPending(database, session, client);
  const pulled = await pullChanges(database, session, client);
  return { ...pushed, ...pulled };
}
