import { detectFieldConflicts, getEntityClassification, createWorkspaceDescriptor, createOutboxOperation, retryDelay, shouldApplyRemote, setActiveWorkspace, getActiveWorkspace, addRecord, updateRecord, deleteRecord, restoreRecord, serializeWorkspace, parseWorkspace, mergeByReliableIdentity, createTimer, transitionTimer, finalizeTimer, findOverlaps, remapRelationships, resolveStableRelationships, pullChanges, resolveStoredConflict } from './cloudSync';

class MemoryTable {
  constructor(key = 'id') { this.key = key; this.rows = []; this.nextId = 1; }
  async add(row) { const value = { ...row }; if (value[this.key] == null && this.key === 'id') value.id = this.nextId++; this.rows.push(value); return value[this.key]; }
  async put(row) { const value = { ...row }; const existing = this.rows.find(item => item[this.key] === value[this.key]); if (existing) Object.assign(existing, value); else this.rows.push(value); return value[this.key]; }
  async get(id) { return this.rows.find(row => row[this.key] === id); }
  async update(id, patch) { const row = await this.get(id); if (row) Object.assign(row, patch); }
  async delete(id) { this.rows = this.rows.filter(row => row[this.key] !== id); }
  where(index) { return { equals: value => { const matches = () => this.rows.filter(row => row[index] === value); return { first: async () => matches()[0], toArray: async () => matches(), filter: predicate => ({ first: async () => matches().filter(predicate)[0], toArray: async () => matches().filter(predicate) }) }; } }; }
}

test('classifies existing records and never treats auth as cloud data', () => {
  expect(getEntityClassification('sessions').dataClass).toBe('cloud-structured');
  expect(getEntityClassification('auth').dataClass).toBe('security-sensitive');
});

test('workspace descriptors are account-scoped and distinct from guest', () => {
  const guest = createWorkspaceDescriptor({ profile: 'test' });
  const account = createWorkspaceDescriptor({ profile: 'test', accountId: 'account-a' });
  expect(guest.workspaceId).not.toBe(account.workspaceId);
  expect(account.locked).toBe(true);
});

test('outbox operations have durable idempotency and retry metadata', () => {
  const operation = createOutboxOperation({ workspaceId: 'w', entity: 'sessions', recordId: 's', payload: { durationSeconds: 60 } });
  expect(operation.operationId).toBeTruthy();
  expect(operation.status).toBe('pending');
  expect(retryDelay(2, { random: () => 0.5 })).toBe(4000);
});

test('same-field conflicts are reported while independent fields remain mergeable', () => {
  const conflicts = detectFieldConflicts({ name: 'old', tag: 'old' }, { name: 'local', tag: 'local' }, { name: 'remote', tag: 'old' });
  expect(conflicts).toEqual([{ field: 'name', base: 'old', local: 'local', remote: 'remote' }]);
  expect(shouldApplyRemote(2, 3)).toBe(true);
});

test('active workspace context is explicit and account-scoped', () => {
  const workspace = createWorkspaceDescriptor({ profile: 'integration-test', accountId: 'user-a' });
  setActiveWorkspace(workspace);
  expect(getActiveWorkspace()).toMatchObject({ accountId: 'user-a', workspaceId: workspace.workspaceId });
});

test('account writes assign stable identity on add and preserve it across updates', async () => {
  const database = { sessions: new MemoryTable(), syncOutbox: new MemoryTable('operationId'), transaction: async (_mode, ...args) => args.at(-1)() };
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test', accountId: 'user-a' }));
  const id = await addRecord(database, 'sessions', { durationSeconds: 120, subject: 'Physics' });
  const row = await database.sessions.get(id);
  expect(row.stableId).toBeTruthy();
  expect(row.stableId).toBe(`sessions:${id}`);
  expect(database.syncOutbox.rows).toHaveLength(1);
  expect(database.syncOutbox.rows[0].recordId).toBe(row.stableId);
  await updateRecord(database, 'sessions', id, { durationSeconds: 180 });
  expect((await database.sessions.get(id)).stableId).toBe(row.stableId);
  expect(database.syncOutbox.rows[1].recordId).toBe(row.stableId);
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test' }));
});

test('account session writes include relationship parents in the atomic IndexedDB transaction', async () => {
  const database = {
    semesters: new MemoryTable(), subjects: new MemoryTable(), sessions: new MemoryTable(),
    assessments: new MemoryTable(), gradeEntries: new MemoryTable(), syncOutbox: new MemoryTable('operationId')
  };
  Object.entries(database).forEach(([name, table]) => { table.name = name; });
  let transactionTables = [];
  database.transaction = async (_mode, ...args) => {
    transactionTables = args.slice(0, -1).map(table => table.name);
    return args.at(-1)();
  };
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test', accountId: 'user-a' }));
  await addRecord(database, 'sessions', { durationSeconds: 60, subject: 'Physics', semesterId: 1, subjectId: 2 });
  expect(transactionTables).toEqual(expect.arrayContaining(['semesters', 'subjects', 'sessions', 'syncOutbox']));
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test' }));
});

test('workspace JSON portability round-trips stable identities without exporting security data', () => {
  const data = { format: 'logit-workspace', version: 1, entities: { sessions: [{ id: 4, stableId: 'sessions:4', durationSeconds: 60 }], auth: [{ token: 'must-not-export' }] } };
  const parsed = parseWorkspace(serializeWorkspace(data), 'json');
  expect(parsed.entities.sessions[0].stableId).toBe('sessions:4');
  expect(JSON.parse(serializeWorkspace(data)).entities.auth).toBeUndefined();
});

test('duplicate merging only skips records with reliable identity provenance', () => {
  const result = mergeByReliableIdentity([{ stableId: 'sessions:1' }, { subject: 'Math', durationSeconds: 60 }], [{ stableId: 'sessions:1' }]);
  expect(result.decisions.map(decision => decision.action)).toEqual(['skip-duplicate', 'review']);
  expect(result.result).toHaveLength(1);
});

test('shared timer finalization is idempotent and overlaps are explicit', () => {
  const timer = createTimer({ timerId: 't1', deviceId: 'd1', subjectId: 2 });
  const stopped = transitionTimer(timer, 'stop');
  const finalized = finalizeTimer(stopped, 'session-1');
  expect(finalizeTimer(finalized, 'session-2').finalizedSessionId).toBe('session-1');
  expect(findOverlaps([{ startTime: '2026-01-01T10:00:00Z', endTime: '2026-01-01T11:00:00Z' }, { startTime: '2026-01-01T10:30:00Z', endTime: '2026-01-01T11:30:00Z' }])).toHaveLength(1);
});

test('migration remaps numeric foreign keys to the destination parent identity', () => {
  const sourceRows = {
    semesters: [{ id: 7, stableId: 'semester-origin' }],
    subjects: [{ id: 11, stableId: 'subject-origin', semesterId: 7 }],
    sessions: [], assessments: [], gradeEntries: []
  };
  const targetIds = {
    semesters: new Map([['semester-origin', 103]]),
    subjects: new Map(), sessions: new Map(), assessments: new Map(), gradeEntries: new Map()
  };
  expect(remapRelationships('subjects', sourceRows.subjects[0], sourceRows, targetIds)).toMatchObject({ semesterId: 103 });
});

test('remote payload relationships resolve by stable identity instead of colliding numeric ids', async () => {
  const database = {
    semesters: new MemoryTable(),
    subjects: new MemoryTable()
  };
  await database.semesters.add({ id: 8, stableId: 'semester-device-b' });
  await database.subjects.add({ id: 9, stableId: 'subject-device-b' });
  await expect(resolveStableRelationships(database, 'subjects', {
    id: 1, stableId: 'subject-device-a', semesterId: 1, semesterStableId: 'semester-device-b'
  })).resolves.toMatchObject({ stableId: 'subject-device-a', semesterId: 8 });
});

test('remote payloads without stable relationship metadata are rejected safely', async () => {
  const database = { semesters: new MemoryTable(), subjects: new MemoryTable() };
  await expect(resolveStableRelationships(database, 'subjects', { stableId: 'subject-legacy', semesterId: 1 }))
    .rejects.toThrow('Missing stable semesters relationship');
});

test('pull advances past missing or unsupported journal rows and persists the final cursor', async () => {
  const database = {
    semesters: new MemoryTable(), subjects: new MemoryTable(), sessions: new MemoryTable(),
    assessments: new MemoryTable(), gradeEntries: new MemoryTable(), syncCheckpoints: new MemoryTable('workspaceId'),
    syncOutbox: new MemoryTable('operationId'), syncConflicts: new MemoryTable(),
    transaction: async (_mode, ...args) => args.at(-1)()
  };
  const pages = [[
    { revision: 1, entity: 'futureEntity', record_id: 'future', },
    { revision: 2, entity: 'sessions', record_id: 'gone' }
  ]];
  const client = {
    pullJournal: async () => pages.shift() || [],
    getRecord: async () => null
  };
  const result = await pullChanges(database, { workspaceId: 'workspace-a' }, client);
  expect(result.cursor).toBe(2);
  expect((await database.syncCheckpoints.get('workspace-a')).cursor).toBe(2);
});

test('pull preserves a local unresolved edit and records a durable conflict', async () => {
  const database = {
    semesters: new MemoryTable(), subjects: new MemoryTable(), sessions: new MemoryTable(),
    assessments: new MemoryTable(), gradeEntries: new MemoryTable(), syncCheckpoints: new MemoryTable('workspaceId'),
    syncOutbox: new MemoryTable('operationId'), syncConflicts: new MemoryTable(),
    transaction: async (_mode, ...args) => args.at(-1)()
  };
  await database.sessions.add({ id: 1, stableId: 'session-1', durationSeconds: 90 });
  await database.syncOutbox.add({ operationId: 'op-1', recordId: 'session-1', status: 'pending', payload: { durationSeconds: 120 } });
  const client = {
    pullJournal: async () => [{ revision: 1, entity: 'sessions', record_id: 'session-1', version: 2 }],
    getRecord: async () => ({ payload: { durationSeconds: 60 }, version: 2, updated_at: '2026-12-27T00:00:00Z', deleted_at: null })
  };
  await pullChanges(database, { workspaceId: 'workspace-a' }, client);
  await pullChanges(database, { workspaceId: 'workspace-a' }, client);
  expect((await database.sessions.get(1)).durationSeconds).toBe(90);
  expect(database.syncConflicts.rows).toHaveLength(1);
});

test('stored conflict resolution updates one field and queues exactly one retry-safe mutation', async () => {
  const database = {
    sessions: new MemoryTable(), syncOutbox: new MemoryTable('operationId'), syncConflicts: new MemoryTable(),
    transaction: async (_mode, ...args) => args.at(-1)()
  };
  await database.sessions.add({ id: 1, stableId: 'session-1', durationSeconds: 90, subject: 'Physics' });
  await database.syncConflicts.add({ id: 1, workspaceId: 'workspace-a', entity: 'sessions', recordId: 'session-1',
    localPayload: { stableId: 'session-1', durationSeconds: 120, subject: 'Physics' },
    remotePayload: { stableId: 'session-1', durationSeconds: 60, subject: 'Math' }, serverVersion: 3, status: 'open' });
  await resolveStoredConflict(database, 1, { field: 'subject', choice: 'custom', customValue: 'Chemistry' });
  expect((await database.sessions.get(1)).subject).toBe('Chemistry');
  expect(database.syncOutbox.rows).toHaveLength(1);
  expect(database.syncOutbox.rows[0].baseVersion).toBe(3);
  expect((await database.syncConflicts.get(1)).status).toBe('resolved');
});

test('local deletion retains a tombstone and restoration requeues the live record', async () => {
  const database = { sessions: new MemoryTable(), syncOutbox: new MemoryTable('operationId'), transaction: async (_mode, ...args) => args.at(-1)() };
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test', accountId: 'user-a' }));
  const id = await addRecord(database, 'sessions', { durationSeconds: 60 });
  await deleteRecord(database, 'sessions', id);
  expect((await database.sessions.get(id)).deletedAt).toBeTruthy();
  await restoreRecord(database, 'sessions', id);
  expect((await database.sessions.get(id)).deletedAt).toBeNull();
  expect(database.syncOutbox.rows.at(-1).payload.deletedAt).toBeNull();
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test' }));
});
