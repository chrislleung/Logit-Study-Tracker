import {countedSessions} from './cloudSync/timers';
import { detectFieldConflicts, getEntityClassification, createWorkspaceDescriptor, createOutboxOperation, retryDelay, shouldApplyRemote, setActiveWorkspace, getActiveWorkspace, addRecord, updateRecord, deleteRecord, restoreRecord, serializeWorkspace, parseWorkspace, mergeByReliableIdentity, createTimer, transitionTimer, finalizeTimer, findOverlaps, remapRelationships, resolveStableRelationships, pushPending, pullChanges, resolveStoredConflict } from './cloudSync';

class MemoryTable {
  constructor(key = 'id') { this.key = key; this.rows = []; this.nextId = 1; }
  async add(row) { const value = { ...row }; if (value[this.key] == null && this.key === 'id') value.id = this.nextId++; this.rows.push(value); return value[this.key]; }
  async put(row) { const value = { ...row }; const existing = this.rows.find(item => item[this.key] === value[this.key]); if (existing) this.rows[this.rows.indexOf(existing)] = value; else this.rows.push(value); return value[this.key]; }
  async get(id) { return this.rows.find(row => row[this.key] === id); }
  async update(id, patch) { const row = await this.get(id); if (row) Object.assign(row, patch); }
  async delete(id) { this.rows = this.rows.filter(row => row[this.key] !== id); }
  where(index) { return {
    anyOf: (...statuses) => ({sortBy: async key => this.rows.filter(row => statuses.includes(row[index])).sort((a,b) => a[key].localeCompare(b[key]))}),
    equals: value => { const matches = () => this.rows.filter(row => row[index] === value); return { first: async () => matches()[0], toArray: async () => matches(), filter: predicate => ({ first: async () => matches().filter(predicate)[0], toArray: async () => matches().filter(predicate) }) }; } }; }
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

test('restore rejects expiration, missing parents and repeat attempts', async () => {
  const db = { sessions:new MemoryTable(), subjects:new MemoryTable(), syncOutbox:new MemoryTable('operationId'),
    transaction:async (_mode,...args) => args.at(-1)() };
  await db.sessions.add({ id:1,stableId:'s',subjectId:2,deletedAt:new Date(Date.now()-30*86400000).toISOString() });
  await expect(restoreRecord(db,'sessions',1)).rejects.toThrow(/expired/);
  await db.sessions.update(1,{deletedAt:new Date().toISOString()});
  await expect(restoreRecord(db,'sessions',1)).rejects.toThrow(/parent/);
  await db.subjects.add({id:2,stableId:'c'});
  await restoreRecord(db,'sessions',1);
  await expect(restoreRecord(db,'sessions',1)).rejects.toThrow(/unavailable/);
});

test('base versions stay local and structured comparisons ignore object property order', () => {
  const payload = {name:'edited',_sync:{version:7,payload:{name:'before'}}};
  const op = createOutboxOperation({workspaceId:'w',entity:'subjects',recordId:'c',payload});
  expect(op.payload).toEqual({name:'edited'});
  expect(op.baseVersion).toBe(7);
  expect(op.basePayload).toEqual({name:'before'});
  expect(detectFieldConflicts({weights:{a:1,b:2}}, {weights:{b:2,a:1}}, {weights:{a:3,b:2}})).toEqual([]);
});

test('conflict choices cannot overwrite a newer displayed revision', async () => {
  const db = { sessions:new MemoryTable(),syncConflicts:new MemoryTable(),syncOutbox:new MemoryTable('operationId'),
    transaction:async (_mode,...args) => args.at(-1)() };
  await db.syncConflicts.add({id:1,status:'open',revision:'second',remotePayload:{name:'newer'}});
  await expect(resolveStoredConflict(db,1,{revision:'first',choices:{}})).rejects.toThrow(/Review/);
  expect(db.syncOutbox.rows).toHaveLength(0);
});

function recoveryDatabase() {
  return {
    semesters:new MemoryTable(), subjects:new MemoryTable(), sessions:new MemoryTable(),
    assessments:new MemoryTable(), gradeEntries:new MemoryTable(), syncCheckpoints:new MemoryTable('workspaceId'),
    syncOutbox:new MemoryTable('operationId'), syncConflicts:new MemoryTable(),
    transaction:async (_mode,...args) => args.at(-1)()
  };
}

test('rejected restore from a slow clock hides expired content before scheduled cleanup', async () => {
  const db = recoveryDatabase();
  const workspaceId = 'w';
  await db.sessions.add({id:1,stableId:'s',subject:'private',deletedAt:null});
  await db.syncOutbox.add(createOutboxOperation({workspaceId,entity:'sessions',recordId:'s',type:'restore',baseVersion:3,payload:{subject:'private'}}));
  const client = {
    applyMutation:async () => [{accepted:false,record_version:3}],
    getRecord:async () => ({payload:{subject:'private'},version:3,deleted_at:new Date().toISOString()})
  };
  await pushPending(db,{workspaceId},client);
  expect(await db.sessions.get(1)).toMatchObject({_expired:true,stableId:'s'});
  expect((await db.sessions.get(1)).subject).toBeUndefined();
  expect(db.syncOutbox.rows[0].status).toBe('expired');
  await expect(restoreRecord(db,'sessions',1)).rejects.toThrow(/expired/);
});

test('assignment recovery uses the local parent id and sends its stable identity', async () => {
  const db = recoveryDatabase();
  const workspace = createWorkspaceDescriptor({profile:'test',accountId:'a'});
  const deletedAt = new Date().toISOString();
  await db.semesters.add({id:4,stableId:'semester'});
  await db.subjects.add({id:10,stableId:'course',semesterId:4,deletedAt,_sync:{version:2}});
  await db.assessments.add({id:7,subjectId:10,stableId:'assignment',deletedAt,_sync:{version:4}});
  await expect(restoreRecord(db,'assessments',7,{workspace})).rejects.toThrow(/parent/);
  await restoreRecord(db,'subjects',10,{workspace});
  await restoreRecord(db,'assessments',7,{workspace});
  expect(db.syncOutbox.rows[0]).toMatchObject({type:'restore',baseVersion:2,payload:{semesterStableId:'semester'}});
  expect(db.syncOutbox.rows[1]).toMatchObject({type:'restore',baseVersion:4,payload:{subjectStableId:'course'}});
});

test('a remote deletion racing an edit needs a decision and another edit invalidates the old choice', async () => {
  const db = recoveryDatabase();
  const workspaceId = 'w';
  const base = {stableId:'s',tag:'old',deletedAt:null};
  const local = {...base,tag:'new',_sync:{version:1,payload:base}};
  await db.sessions.add({...local,id:1});
  await db.syncOutbox.add(createOutboxOperation({workspaceId,entity:'sessions',recordId:'s',payload:local}));
  const client = {
    pullJournal:async () => [{revision:2,entity:'sessions',record_id:'s'}],
    getRecord:async () => ({payload:base,version:2,deleted_at:new Date().toISOString()})
  };
  await pullChanges(db,{workspaceId},client);
  const row = db.syncConflicts.rows[0];
  expect(row.fields.map(field => field.field)).toEqual(['deletedAt']);
  const revision = row.revision;
  await pullChanges(db,{workspaceId},client);
  expect(db.syncConflicts.rows[0].revision).toBe(revision);
  client.getRecord = async () => ({payload:{...base,tag:'other'},version:3,deleted_at:null});
  await pullChanges(db,{workspaceId},client);
  expect(db.syncConflicts.rows).toHaveLength(1);
  await expect(resolveStoredConflict(db,row.id,{revision,choices:{deletedAt:{choice:'local'}}})).rejects.toThrow(/Review/);
  expect((await db.sessions.get(1)).tag).toBe('new');
});

test('timer overlap totals use the interval union and preserve the original rows',()=>{
  const start=Date.parse('2026-12-28T00:00:00Z');
  const row=(id,a,b)=>({timerId:id,stableId:id,startTime:new Date(start+a*1000).toISOString(),endTime:new Date(start+b*1000).toISOString(),durationSeconds:b-a});
  const rows=[row('a',0,60),row('b',5,25),row('c',30,90)];
  expect(findOverlaps(rows)).toHaveLength(2);
  expect(countedSessions(rows).reduce((n,r)=>n+r.durationSeconds,0)).toBe(90);
  expect(rows[1].durationSeconds).toBe(20);
});

test('portable CSV safely round trips quoted fields and excludes local base snapshots',()=>{
  const row={id:3,stableId:'=unsafe',name:'Text, "quoted"\nnext',_sync:{payload:{name:'private'}}};
  const csv=serializeWorkspace({entities:{subjects:[row]}},'csv');
  expect(csv).toContain("'=unsafe");
  expect(csv).not.toContain('private');
  expect(parseWorkspace(csv,'csv').entities.subjects[0]).toEqual({id:3,stableId:'=unsafe',name:row.name});
  expect(()=>parseWorkspace(csv.replace("'=unsafe",'mismatch'),'csv')).toThrow(/identifiers/);
  expect(()=>parseWorkspace(csv.slice(0,-1),'csv')).toThrow();
});
