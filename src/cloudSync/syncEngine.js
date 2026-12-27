import { createOutboxOperation } from './outbox';

export const SYNC_PROTOCOL_VERSION = 1;

export function createCheckpoint(workspaceId) {
  return { workspaceId, protocolVersion: SYNC_PROTOCOL_VERSION, cursor: null, bootstrapComplete: false, updatedAt: new Date().toISOString() };
}

export function buildMutation({ workspaceId, entity, recordId, payload, baseVersion }) {
  return createOutboxOperation({ workspaceId, entity, recordId, payload, baseVersion });
}

export function shouldApplyRemote(localVersion, remoteVersion) {
  return localVersion == null || remoteVersion > localVersion;
}

export function advanceCheckpoint(checkpoint, cursor) {
  if (!cursor) return checkpoint;
  return { ...checkpoint, cursor, updatedAt: new Date().toISOString() };
}

