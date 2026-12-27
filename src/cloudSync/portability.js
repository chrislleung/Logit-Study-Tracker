import { ensureStableId } from './ids';

export const PORTABLE_ENTITIES = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries'];
export const PORTABLE_FORMAT_VERSION = 1;

export async function exportWorkspace(database) {
  const entities = {};
  for (const entity of PORTABLE_ENTITIES) entities[entity] = await database[entity].toArray();
  return { format: 'logit-workspace', version: PORTABLE_FORMAT_VERSION, exportedAt: new Date().toISOString(), entities };
}

export function serializeWorkspace(data, format = 'json') {
  const portable = { ...data, entities: Object.fromEntries(PORTABLE_ENTITIES.map(entity => [entity, data.entities?.[entity] || []])) };
  if (format === 'json') return JSON.stringify(portable, null, 2);
  if (format !== 'csv') throw new Error('Unsupported export format');
  const rows = [['entity', 'stableId', 'id', 'payload']];
  for (const entity of PORTABLE_ENTITIES) for (const record of data.entities?.[entity] || []) rows.push([entity, record.stableId || '', record.id ?? '', JSON.stringify(record)]);
  return rows.map(row => row.map(csvEscape).join(',')).join('\n');
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function parseWorkspace(text, format = 'json') {
  if (format === 'json') {
    const value = JSON.parse(text);
    if (value?.format !== 'logit-workspace' || value.version > PORTABLE_FORMAT_VERSION) throw new Error('Unsupported Logit workspace export');
    return value;
  }
  throw new Error('CSV import requires a structured JSON export; CSV is export-only until column mapping is reviewed');
}

export async function mergeWorkspace(database, data) {
  if (!data?.entities) throw new Error('Invalid workspace data');
  const result = { inserted: 0, skippedDuplicates: 0, entities: {} };
  await database.transaction('rw', ...PORTABLE_ENTITIES.map(entity => database[entity]), async () => {
    for (const entity of PORTABLE_ENTITIES) {
      let inserted = 0; let skippedDuplicates = 0;
      for (const source of data.entities[entity] || []) {
        const stableId = ensureStableId(source, entity, source.id);
        const existing = await database[entity].where('stableId').equals(stableId).first();
        if (existing) { skippedDuplicates += 1; continue; }
        const record = { ...source, stableId, deletedAt: source.deletedAt || null, updatedAt: source.updatedAt || new Date().toISOString() };
        await database[entity].put(record);
        inserted += 1;
      }
      result.entities[entity] = { inserted, skippedDuplicates };
      result.inserted += inserted; result.skippedDuplicates += skippedDuplicates;
    }
  });
  return result;
}
