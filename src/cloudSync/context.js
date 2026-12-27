import { createWorkspaceDescriptor } from './workspace';
import { getRuntimeProfile } from './profile';

let activeWorkspace = createWorkspaceDescriptor({ profile: getRuntimeProfile(), accountId: null });

export function getActiveWorkspace() {
  return activeWorkspace;
}

export function setActiveWorkspace(workspace) {
  if (!workspace?.workspaceId) throw new Error('A valid workspace is required');
  activeWorkspace = workspace;
  return activeWorkspace;
}

export function isAccountWorkspace() {
  return Boolean(activeWorkspace.accountId);
}

