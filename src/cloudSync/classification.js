export const DATA_CLASSES = Object.freeze({
  CLOUD_STRUCTURED: 'cloud-structured',
  ACCOUNT_LOCAL: 'account-local',
  DEVICE_LOCAL: 'device-local',
  MEDIA: 'media',
  SECURITY_SENSITIVE: 'security-sensitive',
  DERIVED_CACHE: 'derived-cache'
});

export const SYNC_ENTITY_CATALOG = Object.freeze({
  semesters: { purpose: 'Academic terms', dataClass: DATA_CLASSES.CLOUD_STRUCTURED, owner: 'account', media: false, deletePolicy: 'tombstone-30-days' },
  subjects: { purpose: 'Classes and grading configuration', dataClass: DATA_CLASSES.CLOUD_STRUCTURED, owner: 'account', media: false, deletePolicy: 'tombstone-30-days' },
  sessions: { purpose: 'Study history and timer output', dataClass: DATA_CLASSES.CLOUD_STRUCTURED, owner: 'account', media: false, deletePolicy: 'tombstone-30-days' },
  assessments: { purpose: 'Assignments and grades', dataClass: DATA_CLASSES.CLOUD_STRUCTURED, owner: 'account', media: false, deletePolicy: 'tombstone-30-days' },
  gradeEntries: { purpose: 'Manual grade calculator entries', dataClass: DATA_CLASSES.CLOUD_STRUCTURED, owner: 'account', media: false, deletePolicy: 'tombstone-30-days' },
  preferences: { purpose: 'Portable appearance and study preferences', dataClass: DATA_CLASSES.ACCOUNT_LOCAL, owner: 'account', media: false, deletePolicy: 'replace-latest' },
  devicePreferences: { purpose: 'Window and hardware-specific settings', dataClass: DATA_CLASSES.DEVICE_LOCAL, owner: 'device', media: false, deletePolicy: 'local-only' },
  media: { purpose: 'Customization and document binaries', dataClass: DATA_CLASSES.MEDIA, owner: 'account', media: true, deletePolicy: 'versioned' },
  auth: { purpose: 'Tokens and credentials', dataClass: DATA_CLASSES.SECURITY_SENSITIVE, owner: 'account', media: false, deletePolicy: 'never-sync' },
  derived: { purpose: 'Regenerable indexes and caches', dataClass: DATA_CLASSES.DERIVED_CACHE, owner: 'device', media: false, deletePolicy: 'regenerate' }
});

export function getEntityClassification(entity) {
  return SYNC_ENTITY_CATALOG[entity] || null;
}

export function isCloudEligible(entity) {
  const entry = getEntityClassification(entity);
  return entry?.dataClass === DATA_CLASSES.CLOUD_STRUCTURED || entry?.dataClass === DATA_CLASSES.ACCOUNT_LOCAL;
}

