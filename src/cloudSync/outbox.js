import { createStableId } from './ids';
import { nextRetry } from './retry';

export function createOutboxOperation({ workspaceId, entity, recordId, type = 'upsert', payload, baseVersion = null }) {
  const { _sync, ...data } = payload || {};
  return {
    operationId: createStableId(), workspaceId, entity, recordId, type, payload: data, basePayload: _sync?.payload,
    baseVersion: baseVersion ?? _sync?.version ?? null, status: 'pending', attempt: 0, nextAttemptAt: new Date().toISOString(),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
}

export function markOperationFailed(operation, now = Date.now()) {
  const retry = nextRetry(operation.attempt || 0, now);
  return { ...operation, ...retry, status: 'retry', updatedAt: new Date(now).toISOString() };
}

export function markOperationComplete(operation, serverRevision) {
  return { ...operation, status: 'complete', serverRevision, completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}

