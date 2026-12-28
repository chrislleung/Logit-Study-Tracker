import { createOutboxOperation } from './outbox';
import { protectedWrite } from './workspaceSecurity';
import { withStableRelationships } from './syncRelations';
import { canRestore } from './persistence';

const ignored = new Set(['id', 'stableId', 'updatedAt', '_sync', '_expired', '__proto__', 'constructor', 'prototype']);
const equal = (a,b) => a === b || (a && b && typeof a === 'object' && typeof b === 'object'
  && Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length
  && Object.keys(a).every(k => Object.hasOwn(b,k) && equal(a[k],b[k])));

export function resolveRecord(base = {}, local = {}, remote = {}, resolutions = {}) {
  const merged = { ...remote };
  const conflicts = [];
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  for (const field of keys) {
    if (ignored.has(field)) continue;
    const l = local[field], r = remote[field], original = base[field];
    if (equal(l,r)) continue;
    if (field === 'deletedAt' && (l || r) && !original) {
      // A delete racing an edit requires an explicit record-level decision.
      if (l && r) continue;
      conflicts.push({ field, base: original, local: l, remote: r });
    } else if (!equal(l,original) && !equal(r,original)) {
      conflicts.push({ field, base: original, local: l, remote: r });
    } else if (equal(r,original)) merged[field] = l;
    if (resolutions[field] === 'local') merged[field] = l;
    if (resolutions[field] === 'remote') merged[field] = r;
  }
  return { merged, conflicts };
}

export function detectFieldConflicts(base, local, remote) {
  return resolveRecord(base,local,remote).conflicts;
}

export const academic = ['semesters','subjects','sessions','assessments','gradeEntries'];
export const syncTables = db => [...academic.map(name => db[name]), db.syncConflicts, db.syncOutbox, db.syncCheckpoints].filter(Boolean);

export async function resolveStoredConflict(db, id, options = {}) {
  return protectedWrite(db, syncTables(db), async () => {
    const row = await db.syncConflicts.get(id);
    if (!row || row.status !== 'open' || !row.remotePayload) throw new Error('Conflict is no longer available');
    if (options.revision && options.revision !== row.revision) throw new Error('Changes arrived. Review the new values.');
    const { localPayload: local, remotePayload: remote, entity, recordId, workspaceId } = row;
    if (!academic.includes(entity)) throw new Error('Unsupported record');
    const table = db[entity];
    const current = await table.where('stableId').equals(recordId).first();
    if (!current || (row.revision && !equal(current, local))) throw new Error('Record changed. Sync and review again.');
    const { merged, conflicts } = resolveRecord(row.basePayload,local,remote);
    const choices = options.choices || { [options.field]: options };
    for (const {field} of row.fields || conflicts) {
      const { choice, customValue } = choices[field] || {};
      if (choice === 'local' || (!row.fields && !choice)) merged[field] = local[field];
      else if (choice === 'remote') merged[field] = remote[field];
      else if (choice === 'custom' && !/Id$|^deletedAt$/.test(field)
        && ['number','string'].includes(typeof local[field]) && typeof customValue === typeof local[field]
        && (typeof customValue !== 'number' || Number.isFinite(customValue))) merged[field] = customValue;
      else throw new Error('Choose a valid value for each field');
    }
    if (entity === 'sessions' && choices.durationSeconds && merged.startTime) {
      if (!(merged.durationSeconds > 0)) throw new Error('Duration must be positive');
      const end = new Date(Date.parse(merged.startTime) + merged.durationSeconds * 1000).toISOString();
      if (choices.durationSeconds.choice !== 'custom' && merged.endTime && merged.endTime !== end) throw new Error('Choose matching duration and end time');
      merged.endTime = end;
    }
    if (remote.deletedAt && !merged.deletedAt && !canRestore(remote)) throw new Error('Recovery period expired');
    const payload = { ...merged, stableId: recordId, deletedAt: merged.deletedAt || null, updatedAt: new Date().toISOString() };
    const op = createOutboxOperation({ workspaceId, entity, recordId, baseVersion: row.serverVersion,
      type: payload.deletedAt ? 'delete' : remote.deletedAt ? 'restore' : 'upsert',
      payload: await withStableRelationships(db, entity, payload) });
    op.basePayload = remote;
    const pending = await db.syncOutbox.where('recordId').equals(recordId).toArray();
    for (const old of pending) {
      if (old.entity !== entity || old.workspaceId !== workspaceId) continue;
      if (['pending','retry'].includes(old.status)) throw new Error('Sync local changes before resolving');
      if (old.status === 'conflict') await db.syncOutbox.update(old.operationId,{status:'superseded'});
    }
    const keepDeleted = remote.deletedAt && payload.deletedAt;
    await table.put({ ...(keepDeleted ? remote : payload), id: current.id, _sync: { version: row.serverVersion, payload: remote } });
    if (!keepDeleted) await db.syncOutbox.add(op);
    await db.syncConflicts.update(id, { status: 'resolved', resolvedAt: new Date().toISOString(), resolutionOperationId: keepDeleted ? null : op.operationId });
    return { operation: op, payload };
  });
}
