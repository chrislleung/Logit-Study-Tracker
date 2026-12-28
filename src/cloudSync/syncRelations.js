export const RELATIONS = {
  subjects: [{ field: 'semesterId', stableField: 'semesterStableId', parent: 'semesters' }],
  sessions: [
    { field: 'semesterId', stableField: 'semesterStableId', parent: 'semesters' },
    { field: 'subjectId', stableField: 'subjectStableId', parent: 'subjects' }
  ],
  assessments: [{ field: 'subjectId', stableField: 'subjectStableId', parent: 'subjects' }],
  gradeEntries: [{ field: 'subjectId', stableField: 'subjectStableId', parent: 'subjects' }]
};

export async function withStableRelationships(database, entity, record) {
  const payload = { ...record };
  for (const relation of RELATIONS[entity] || []) {
    if (payload[relation.field] == null) continue;
    const parent = await database[relation.parent].get(payload[relation.field]);
    if (parent?.stableId) payload[relation.stableField] = parent.stableId;
  }
  return payload;
}

export async function resolveStableRelationships(database, entity, payload) {
  const resolved = { ...payload };
  delete resolved.id;
  for (const relation of RELATIONS[entity] || []) {
    const stableId = resolved[relation.stableField];
    if (!stableId) {
      if (resolved[relation.field] != null) throw new Error(`Missing stable ${relation.parent} relationship for ${entity}`);
      continue;
    }
    const parent = await database[relation.parent].where('stableId').equals(stableId).first();
    if (!parent) throw new Error(`Missing ${relation.parent} relationship ${stableId} for ${entity}`);
    resolved[relation.field] = parent.id;
    delete resolved[relation.stableField];
  }
  return resolved;
}
