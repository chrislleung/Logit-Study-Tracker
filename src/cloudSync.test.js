import { detectFieldConflicts, getEntityClassification, createWorkspaceDescriptor, createOutboxOperation, retryDelay, shouldApplyRemote, setActiveWorkspace, getActiveWorkspace } from './cloudSync';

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
