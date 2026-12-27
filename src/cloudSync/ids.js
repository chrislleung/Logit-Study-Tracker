// Browser-safe UUID generation with a deterministic fallback for older runtimes.
export function createStableId() {
  if (typeof globalThis !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `logit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
}

export function ensureStableId(record, legacyTable, legacyId) {
  return record?.stableId || record?.idempotencyKey || `${legacyTable}:${legacyId}`;
}
