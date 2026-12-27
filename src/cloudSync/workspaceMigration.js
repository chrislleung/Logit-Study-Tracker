import Dexie from 'dexie';
import { ensureStableId } from './ids';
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
};

export function openWorkspaceDatabase(profile, accountId) {
  const database = new Dexie(`StudyTrackerDB-${workspaceName(profile, accountId)}`);
  database.version(4).stores(TABLES);
  return database;
}

export async function migrateGuestWorkspace(source, profile, accountId) {
  const target = openWorkspaceDatabase(profile, accountId);
  await target.open();
  await target.transaction('rw', ...Object.keys(TABLES).map(name => target[name]), async () => {
    for (const entity of ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries']) {
      const rows = await source[entity].toArray();
      for (const row of rows) {
        const stableId = ensureStableId(row, entity, row.id);
        const existing = await target[entity].where('stableId').equals(stableId).first();
        if (!existing) await target[entity].put({ ...row, stableId, updatedAt: row.updatedAt || new Date().toISOString(), deletedAt: row.deletedAt || null });
      }
    }
  });
  await target.close();
}

