import { initializeWorkspaceEncryption,unlockWorkspace,protectedWrite,backupGuest } from './workspaceSecurity';
import { installPrivateIndexes } from './privateIndexes';
import Dexie from 'dexie';
import { ensureStableId } from './ids';
import { createOutboxOperation } from './outbox';
import { withStableRelationships } from './syncRelations';
import { workspaceName } from './profile';

const TABLES = {
  semesters: '++id, archived, stableId, updatedAt, deletedAt',
  subjects: '++id, semesterId, stableId, updatedAt, deletedAt',
  sessions: '++id, semesterId, subject, subjectId, stableId, updatedAt, deletedAt',
  assessments: '++id, subjectId, type, stableId, updatedAt, deletedAt',
  gradeEntries: '++id, subjectId, category, stableId, updatedAt, deletedAt',
  syncOutbox: 'operationId, workspaceId, status, nextAttemptAt, entity, recordId, createdAt',
  syncCheckpoints: 'workspaceId, cursor, updatedAt',
  syncConflicts: '++id, workspaceId, entity, recordId, status, createdAt',
  workspaceMeta: 'workspaceId, accountId, profile, updatedAt'
  ,workspaceVault: 'id, workspaceId, schemaVersion, updatedAt'
};

const MIGRATION_ORDER = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries'];
const RELATIONSHIPS = {
  subjects: { semesterId: 'semesters' },
  sessions: { semesterId: 'semesters', subjectId: 'subjects' },
  assessments: { subjectId: 'subjects' },
  gradeEntries: { subjectId: 'subjects' }
};

export function openWorkspaceDatabase(profile, accountId) {
  const database = new Dexie(`StudyTrackerDB-${workspaceName(profile, accountId)}`);
  installPrivateIndexes(database);
  database.version(4).stores(TABLES);
  database.version(5).stores(TABLES);
  return database;
}

function stableKey(entity, row) {
  return ensureStableId(row, entity, row.id);
}

function sourceRowForId(rows, id) {
  return rows.find(row => String(row.id) === String(id));
}

function resolveTargetId(entity, value, sourceRows, targetIds) {
  if (value == null) return value;
  const byStableId = targetIds[entity].get(String(value));
  if (byStableId != null) return byStableId;
  const source = sourceRowForId(sourceRows[entity], value);
  if (!source) throw new Error(`Migration cannot resolve ${entity} relationship ${value}`);
  const resolved = targetIds[entity].get(stableKey(entity, source));
  if (resolved == null) throw new Error(`Migration ordering error for ${entity} relationship ${value}`);
  return resolved;
}

export function remapRelationships(entity, row, sourceRows, targetIds) {
  const result = { ...row };
  for (const [field, parentEntity] of Object.entries(RELATIONSHIPS[entity] || {})) {
    if (result[field] != null) result[field] = resolveTargetId(parentEntity, result[field], sourceRows, targetIds);
  }
  return result;
}

export function createMigrationBackup(sourceRows) {
  return {
    format: 'logit-pre-migration-backup',
    version: 1,
    createdAt: new Date().toISOString(),
    entities: Object.fromEntries(MIGRATION_ORDER.map(entity => [entity, sourceRows[entity].map(row => ({ ...row }))]))
  };
}

export async function migrateGuestWorkspace(source, profile, accountId, { onBackup } = {}) {
  const target = openWorkspaceDatabase(profile, accountId);
  await target.open();
  try {
    // First connection only. Locked tables are empty by design and are
    // repopulated from the vault. Never stage a fresh import into those tables.
    const vault=await target.workspaceVault.get('workspace-vault');
    if (vault && !vault.importing) {
      target.close();
      return { migrated: [], existingWorkspace: true };
    }
    const sourceRows = Object.fromEntries(await Promise.all(MIGRATION_ORDER.map(async entity => [entity, await source[entity].toArray()])));
    const backup = createMigrationBackup(sourceRows);
    if (onBackup) await onBackup(backup);
    await initializeWorkspaceEncryption(target,accountId,null,true);
    await unlockWorkspace(target,accountId);
    await backupGuest(target,backup);
    const targetIds = Object.fromEntries(MIGRATION_ORDER.map(entity => [entity, new Map()]));
    const migrated = [];
    const workspaceId = workspaceName(profile, accountId);
    await protectedWrite(target, [], async () => {
      await target.workspaceVault.update('workspace-vault',{importing:false});
      for (const entity of MIGRATION_ORDER) {
        for (const sourceRow of sourceRows[entity]) {
          const stableId = stableKey(entity, sourceRow);
          const existing = await target[entity].where('stableId').equals(stableId).first();
          if (existing) {
            targetIds[entity].set(stableId, existing.id);
            migrated.push({ entity, stableId, action: 'existing' });
            continue;
          }
          const remapped = remapRelationships(entity, sourceRow, sourceRows, targetIds);
          delete remapped.id;
          const id = await target[entity].add({
            ...remapped,
            stableId,
            updatedAt: sourceRow.updatedAt || new Date().toISOString(),
            deletedAt: sourceRow.deletedAt || null
          });
          const migratedRecord = await target[entity].get(id);
          const syncPayload = await withStableRelationships(target, entity, migratedRecord);
          await target.syncOutbox.add(createOutboxOperation({
            workspaceId,
            entity,
            recordId: stableId,
            type: migratedRecord.deletedAt ? 'delete' : 'upsert',
            payload: syncPayload
          }));
          targetIds[entity].set(stableId, id);
          migrated.push({ entity, stableId, action: 'imported' });
        }
      }
    });
    await target.close();
    return { backup, migrated };
  } catch (error) {
    await target.close();
    throw error;
  }
}
