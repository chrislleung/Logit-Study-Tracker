export function detectFieldConflicts(base = {}, local = {}, remote = {}) {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  return [...keys].filter(key => local[key] !== base[key] && remote[key] !== base[key] && local[key] !== remote[key])
    .map(field => ({ field, base: base[field], local: local[field], remote: remote[field] }));
}

export function resolveRecord(base, local, remote, resolutions = {}) {
  const conflicts = detectFieldConflicts(base, local, remote);
  const merged = { ...remote };
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    if (local[key] !== base[key] && remote[key] === base[key]) merged[key] = local[key];
    if (resolutions[key] === 'local') merged[key] = local[key];
    if (resolutions[key] === 'remote') merged[key] = remote[key];
  }
  return { merged, conflicts };
}

import { createOutboxOperation } from './outbox';

// Resolve one durable conflict and queue the selected value as a new mutation.
// The conflict is marked resolved in the same IndexedDB transaction so retrying
// the UI cannot create a second resolution operation.
export async function resolveStoredConflict(database, conflictId, { field, choice, customValue } = {}) {
  const conflict = await database.syncConflicts.get(conflictId);
  if (!conflict || conflict.status !== 'open') throw new Error('Conflict is no longer open');
  if (!field || !['local', 'remote', 'custom'].includes(choice)) throw new Error('Choose local, remote, or custom conflict value');
  const local = conflict.localPayload || {};
  const remote = conflict.remotePayload || {};
  if (!(field in local) && !(field in remote)) throw new Error('Conflict field is not present in either candidate');
  const merged = { ...remote, ...local };
  merged[field] = choice === 'local' ? local[field] : choice === 'remote' ? remote[field] : customValue;
  const table = database[conflict.entity];
  if (!table) throw new Error('Conflict entity is not supported');
  const current = await table.where('stableId').equals(conflict.recordId).first();
  if (!current) throw new Error('Conflicted local record is unavailable');
  const payload = { ...merged, stableId: conflict.recordId };
  const operation = createOutboxOperation({
    workspaceId: conflict.workspaceId,
    entity: conflict.entity,
    recordId: conflict.recordId,
    payload,
    baseVersion: conflict.serverVersion || null
  });
  await database.transaction('rw', table, database.syncOutbox, database.syncConflicts, async () => {
    await table.update(current.id, { ...payload, updatedAt: new Date().toISOString(), deletedAt: payload.deletedAt || null });
    await database.syncOutbox.add(operation);
    await database.syncConflicts.update(conflictId, {
      status: 'resolved',
      resolution: { field, choice, customValue: choice === 'custom' ? customValue : undefined },
      resolvedAt: new Date().toISOString(),
      resolutionOperationId: operation.operationId
    });
  });
  return { operation, payload };
}
