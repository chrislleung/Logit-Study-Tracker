import { detectFieldConflicts, getEntityClassification, createWorkspaceDescriptor, createOutboxOperation, retryDelay, shouldApplyRemote, setActiveWorkspace, getActiveWorkspace, addRecord, serializeWorkspace, parseWorkspace, mergeByReliableIdentity, createTimer, transitionTimer, finalizeTimer, findOverlaps } from './cloudSync';

class MemoryTable {
  constructor(key = 'id') { this.key = key; this.rows = []; this.nextId = 1; }
  async add(row) { const value = { ...row }; if (value[this.key] == null && this.key === 'id') value.id = this.nextId++; this.rows.push(value); return value[this.key]; }
  async get(id) { return this.rows.find(row => row[this.key] === id); }
  async update(id, patch) { const row = await this.get(id); if (row) Object.assign(row, patch); }
  async delete(id) { this.rows = this.rows.filter(row => row[this.key] !== id); }
  where(index) { return { equals: value => ({ first: async () => this.rows.find(row => row[index] === value) }) }; }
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

test('account writes use the stable record identity in the durable outbox', async () => {
  const database = { sessions: new MemoryTable(), syncOutbox: new MemoryTable('operationId'), transaction: async (_mode, ...args) => args.at(-1)() };
  setActiveWorkspace(createWorkspaceDescriptor({ profile: 'integration-test', accountId: 'user-a' }));
  const id = await addRecord(database, 'sessions', { durationSeconds: 120, subject: 'Physics' });
  const row = await database.sessions.get(id);
  expect(row.stableId).toBeTruthy();
  expect(database.syncOutbox.rows).toHaveLength(1);
  expect(database.syncOutbox.rows[0].recordId).toBe(row.stableId);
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
