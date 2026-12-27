export function detectFieldConflicts(base = {}, local = {}, remote = {}) {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  return [...keys].filter(key => local[key] !== base[key] && remote[key] !== base[key] && local[key] !== remote[key])
    .map(field => ({ field, base: base[field], local: local[field], remote: remote[field] }));
}

export function resolveRecord(base, local, remote, resolutions = {}) {
  const conflicts = detectFieldConflicts(base, local, remote);
  const merged = { ...remote };
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    if (local[key] !== base[key] && remote[key] === base[key]) merged[key] = local[key];
    if (resolutions[key] === 'local') merged[key] = local[key];
    if (resolutions[key] === 'remote') merged[key] = remote[key];
  }
  return { merged, conflicts };
}

