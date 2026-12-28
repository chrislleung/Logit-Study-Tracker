import { installPrivateIndexes } from './cloudSync/privateIndexes';
// src/db.js
import Dexie from 'dexie';
import { findLegacySessionSubjectId } from './classOperations';
import { ensureStableId } from './cloudSync/ids';
import { getRuntimeProfile } from './cloudSync/profile';
import { getProfileStorage, workspaceName } from './cloudSync/profile';

// Profile names are part of the database name so development and test builds
// cannot open the ordinary guest database by accident.
const activeAccountId = getProfileStorage('activeAccountId');
export const db = new Dexie(`StudyTrackerDB-${workspaceName(getRuntimeProfile(), activeAccountId)}`);

if (activeAccountId) installPrivateIndexes(db);

db.version(1).stores({
  semesters: '++id, archived', // Primary key 'id' (auto-incremented)
  subjects: '++id, semesterId', 
  sessions: '++id, semesterId, subject',
  assessments: '++id, subjectId, type',
  gradeEntries: '++id, subjectId, category' // Manual calculator entries
});

// Sessions created by older releases are matched only when one class in the
// recorded semester has the same normalized name. Ambiguous/unmatched rows are
// intentionally left untouched so a migration can never guess incorrectly.
db.version(2).stores({
  semesters: '++id, archived',
  subjects: '++id, semesterId',
  sessions: '++id, semesterId, subject, subjectId',
  assessments: '++id, subjectId, type',
  gradeEntries: '++id, subjectId, category'
}).upgrade(async transaction => {
  const subjects = await transaction.table('subjects').toArray();
  await transaction.table('sessions').toCollection().modify(session => {
    if (session.subjectId != null) return;
    const subjectId = findLegacySessionSubjectId(subjects, session);
    if (subjectId != null) session.subjectId = subjectId;
  });
});

// Cloud-sync metadata is deliberately kept separate from the existing academic
// records. This lets guest mode and legacy identifiers continue working while
// migrations add durable, account-scoped sync state around them.
db.version(3).stores({
  semesters: '++id, archived, stableId, updatedAt, deletedAt',
  subjects: '++id, semesterId, stableId, updatedAt, deletedAt',
  sessions: '++id, semesterId, subject, subjectId, stableId, updatedAt, deletedAt',
  assessments: '++id, subjectId, type, stableId, updatedAt, deletedAt',
  gradeEntries: '++id, subjectId, category, stableId, updatedAt, deletedAt',
  syncOutbox: 'operationId, workspaceId, status, nextAttemptAt, entity, recordId, createdAt',
  syncCheckpoints: 'workspaceId, cursor, updatedAt',
  syncConflicts: '++id, workspaceId, entity, recordId, status, createdAt',
  workspaceMeta: 'workspaceId, accountId, profile, updatedAt'
});

db.version(4).stores({
  semesters: '++id, archived, stableId, updatedAt, deletedAt',
  subjects: '++id, semesterId, stableId, updatedAt, deletedAt',
  sessions: '++id, semesterId, subject, subjectId, stableId, updatedAt, deletedAt',
  assessments: '++id, subjectId, type, stableId, updatedAt, deletedAt',
  gradeEntries: '++id, subjectId, category, stableId, updatedAt, deletedAt',
  syncOutbox: 'operationId, workspaceId, status, nextAttemptAt, entity, recordId, createdAt',
  syncCheckpoints: 'workspaceId, cursor, updatedAt',
  syncConflicts: '++id, workspaceId, entity, recordId, status, createdAt',
  workspaceMeta: 'workspaceId, accountId, profile, updatedAt'
}).upgrade(async transaction => {
  for (const entity of ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries']) {
    await transaction.table(entity).toCollection().modify(record => {
      record.stableId = ensureStableId(record, entity, record.id);
      record.updatedAt = record.updatedAt || new Date(0).toISOString();
      if (record.deletedAt === undefined) record.deletedAt = null;
    });
  }
});

db.version(5).stores({
  semesters: '++id, archived, stableId, updatedAt, deletedAt',
  subjects: '++id, semesterId, stableId, updatedAt, deletedAt',
  sessions: '++id, semesterId, subject, subjectId, stableId, updatedAt, deletedAt',
  assessments: '++id, subjectId, type, stableId, updatedAt, deletedAt',
  gradeEntries: '++id, subjectId, category, stableId, updatedAt, deletedAt',
  syncOutbox: 'operationId, workspaceId, status, nextAttemptAt, entity, recordId, createdAt',
  syncCheckpoints: 'workspaceId, cursor, updatedAt',
  syncConflicts: '++id, workspaceId, entity, recordId, status, createdAt',
  workspaceMeta: 'workspaceId, accountId, profile, updatedAt',
  workspaceVault: 'id, workspaceId, schemaVersion, updatedAt'
});
