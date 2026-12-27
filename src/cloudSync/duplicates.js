export function duplicateKey(record) {
  if (record?.stableId) return `stable:${record.stableId}`;
  if (record?.sourceProfile && record?.sourceTable && record?.sourceId != null) return `source:${record.sourceProfile}:${record.sourceTable}:${record.sourceId}`;
  return null;
}

export function findReliableDuplicates(incoming = [], existing = []) {
  const known = new Map(existing.map(record => [duplicateKey(record), record]).filter(([key]) => key));
  return incoming.map(record => ({ record, duplicate: known.get(duplicateKey(record)) || null, reliable: Boolean(duplicateKey(record)) }));
}

export function mergeByReliableIdentity(incoming = [], existing = []) {
  const result = [...existing];
  const decisions = [];
  const matches = findReliableDuplicates(incoming, existing);
  for (const match of matches) {
    if (match.duplicate) decisions.push({ action: 'skip-duplicate', incoming: match.record, existing: match.duplicate });
    else if (match.reliable) { result.push(match.record); decisions.push({ action: 'insert', incoming: match.record }); }
    else decisions.push({ action: 'review', incoming: match.record });
  }
  return { result, decisions };
}

