/* global globalThis:readonly */
import { createOutboxOperation } from './outbox';
import { createStableId, ensureStableId } from './ids';
import { getActiveWorkspace } from './context';
import { isCloudEligible } from './classification';
import { withStableRelationships } from './syncRelations';
import { protectedWrite } from './workspaceSecurity';

const SYNC_TABLE = 'syncOutbox';
const CLOUD_TABLES = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries'];

function withMetadata(record, entity, id) {
  return {
    ...record,
    stableId: ensureStableId(record, entity, id),
    updatedAt: new Date().toISOString(),
    deletedAt: record.deletedAt || null
  };
}

export async function writeMutation(database, entity, operation, options = {}) {
  if (!database?.[entity]) throw new Error(`Unknown local entity: ${entity}`);
  const workspace = options.workspace || getActiveWorkspace();
  const shouldQueue = Boolean(workspace?.accountId) && isCloudEligible(entity);
  const tables = shouldQueue
    ? [...CLOUD_TABLES.map(name => database[name]), database[SYNC_TABLE]]
    : operation.restore ? CLOUD_TABLES.map(name => database[name]).filter(Boolean) : [database[entity]];

  const result = await protectedWrite(database, tables, async () => {
    const table = database[entity];
    let recordId = operation.id;
    let record;
    let type = operation.type || 'upsert';

    if (type === 'add') {
      const prepared = { ...(operation.payload || {}), updatedAt: new Date().toISOString(), deletedAt: operation.payload?.deletedAt || null };
      if (shouldQueue && !prepared.stableId && globalThis.crypto?.randomUUID) prepared.stableId = createStableId();
      recordId = await table.add(prepared);
      record = await table.get(recordId);
      if (!record.stableId) {
        await table.update(recordId, withMetadata(record, entity, recordId));
        record = await table.get(recordId);
      }
    } else if (type === 'update') {
      const before = await table.get(operation.id);
      if (!before) throw new Error(`Cannot update missing ${entity} record ${operation.id}`);
      if (operation.restore) {
        if (!before.deletedAt || !canRestore(before)) throw new Error('Recovery period expired or already restored');
        for (const [field, parent] of [['semesterId','semesters'], ['subjectId','subjects']]) {
          if (before[field] == null) continue;
          const row = await database[parent].get(before[field]);
          if (!row || row.deletedAt) throw new Error('Restore the parent semester or class first');
        }
      }
      const prepared = withMetadata({ ...before, ...operation.patch }, entity, operation.id);
      await table.update(operation.id, prepared);
      record = await table.get(operation.id);
    } else if (type === 'delete') {
      record = await table.get(operation.id);
      if (!record) return null;
      // Retain a local tombstone so the recovery UI can restore it during the
      // bounded retention window and so offline deletion remains replayable.
      record = withMetadata({ ...record, deletedAt: new Date().toISOString() }, entity, operation.id);
      await table.update(operation.id, record);
    } else {
      throw new Error(`Unsupported mutation type: ${type}`);
    }

    if (shouldQueue) {
      const syncPayload = await withStableRelationships(database, entity, record);
      await database[SYNC_TABLE].add(createOutboxOperation({
        workspaceId: workspace.workspaceId,
        entity,
        recordId: String(record?.stableId || recordId),
        type: operation.restore ? 'restore' : type === 'delete' ? 'delete' : 'upsert',
        payload: type === 'delete' ? { ...syncPayload, deletedAt: new Date().toISOString() } : syncPayload,
        baseVersion: operation.baseVersion || null
      }));
    }
    return recordId;
  });
  return result;
}

export const addRecord = (database, entity, payload, options) => writeMutation(database, entity, { type: 'add', payload }, options);
export const updateRecord = (database, entity, id, patch, options) => writeMutation(database, entity, { type: 'update', id, patch }, options);
export const deleteRecord = (database, entity, id, options) => writeMutation(database, entity, { type: 'delete', id }, options);

export const recoveryDeadline = row => Date.parse(row.deletedAt) + 30 * 86400000;
export const canRestore = row => !!row.deletedAt && recoveryDeadline(row) > Date.now() && !row._expired;
export const restoreRecord = async (database, entity, id, options = {}) => {
  const record = await database[entity].get(id);
  if (!record || !record.deletedAt) throw new Error('Deleted record is unavailable for restoration');
  return writeMutation(database, entity, { type: 'update', restore: true, id, patch: { deletedAt: null } }, options);
};

export async function updateManyRecords(database, changes, options = {}) {
  const workspace = options.workspace || getActiveWorkspace();
  const shouldQueue = Boolean(workspace?.accountId);
  const entities = [...new Set(changes.map(change => change.entity))];
  const tables = shouldQueue
    ? [...CLOUD_TABLES.map(name => database[name]), database[SYNC_TABLE]]
    : entities.map(entity => database[entity]);
  const result = await protectedWrite(database, tables, async () => {
    const results = [];
    for (const change of changes) {
      const table = database[change.entity];
      const before = await table.get(change.id);
      if (!before) continue;
      await table.update(change.id, withMetadata({ ...before, ...change.patch }, change.entity, change.id));
      const after = await table.get(change.id);
      results.push(after);
      if (shouldQueue && isCloudEligible(change.entity)) {
        const syncPayload = await withStableRelationships(database, change.entity, after);
        await database[SYNC_TABLE].add(createOutboxOperation({
          workspaceId: workspace.workspaceId,
          entity: change.entity,
          recordId: String(after.stableId || change.id),
          payload: syncPayload,
          baseVersion: change.baseVersion || null
        }));
      }
    }
    return results;
  });
  return result;
}
