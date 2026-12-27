import { createStableId } from './ids';
import { workspaceName } from './profile';

export function createWorkspaceDescriptor({ profile = 'guest', accountId = null, deviceId = null } = {}) {
  return {
    workspaceId: workspaceName(profile, accountId),
    profile,
    accountId,
    deviceId: deviceId || createStableId(),
    locked: Boolean(accountId),
    offlineUnlockEnabled: false,
    createdAt: new Date().toISOString()
  };
}

export function assertWorkspaceAccess(workspace, requestedAccountId = null) {
  if (!workspace) throw new Error('Workspace is not initialized');
  if (workspace.locked && workspace.accountId !== requestedAccountId) throw new Error('Workspace is locked for another account');
  return true;
}

