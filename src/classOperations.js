import { protectedWrite } from './cloudSync/workspaceSecurity';
import { withStableRelationships } from './cloudSync/syncRelations';
import { createOutboxOperation } from './cloudSync/outbox';
import { createStableId, ensureStableId } from './cloudSync/ids';
import { getActiveWorkspace } from './cloudSync/context';

export const normalizeClassName = name => String(name || '').trim();
export const classNameKey = name => normalizeClassName(name).toLocaleLowerCase();

const shouldQueue = database => Boolean(database.syncOutbox && getActiveWorkspace().accountId);
const withMetadata = (entity, record) => ({ ...record, stableId: ensureStableId(record, entity, record.id), updatedAt: new Date().toISOString(), deletedAt: record.deletedAt || null });
const queue = async (database, entity, record) => {
  if (!shouldQueue(database)) return;
  await database.syncOutbox.add(createOutboxOperation({ workspaceId: getActiveWorkspace().workspaceId, entity, recordId: String(record.stableId || record.id), payload: await withStableRelationships(database, entity, record) }));
};
const queueSessions = async (database, collection) => {
  if (!shouldQueue(database) || !collection?.toArray) return;
  for (const session of await collection.toArray()) {
    await queue(database, 'sessions', await database.sessions.get(session.id));
  }
};

export function findLegacySessionSubjectId(subjects, session) {
  const matches = subjects.filter(subject =>
    subject.semesterId === session.semesterId && classNameKey(subject.name) === classNameKey(session.subject)
  );
  return matches.length === 1 ? matches[0].id : undefined;
}

export function validateUniqueClassName(subjects, semesterId, name, ignoredIds = []) {
  const normalized = normalizeClassName(name);
  if (!normalized) return { valid: false, error: 'Class name cannot be empty.' };
  const ignored = new Set(ignoredIds);
  const conflict = subjects.find(subject =>
    subject.semesterId === semesterId &&
    !ignored.has(subject.id) &&
    classNameKey(subject.name) === classNameKey(normalized)
  );
  return conflict
    ? { valid: false, error: `A class named "${conflict.name}" already exists in that semester.`, conflict }
    : { valid: true, name: normalized };
}

export async function createClass(database, semesterId, name) {
  const subjects = await database.subjects.toArray();
  const validation = validateUniqueClassName(subjects, semesterId, name);
  if (!validation.valid) throw new Error(validation.error);
  const tables = [database.subjects];
  if (shouldQueue(database)) tables.push(database.syncOutbox, database.semesters);
  return protectedWrite(database, tables, async () => {
    const record = withMetadata('subjects', { name: validation.name, semesterId, stableId: createStableId() });
    const id = await database.subjects.add(record);
    await queue(database, 'subjects', { ...record, id });
    return id;
  });
}

const linkedSessions = async (database, subject) => {
  const subjects = await database.subjects.toArray();
  const legacyOwnerIsUnambiguous = subjects.filter(candidate =>
    candidate.semesterId === subject.semesterId && classNameKey(candidate.name) === classNameKey(subject.name)
  ).length === 1;
  return database.sessions.filter(session =>
    session.subjectId === subject.id ||
    (legacyOwnerIsUnambiguous && session.subjectId == null && session.semesterId === subject.semesterId && classNameKey(session.subject) === classNameKey(subject.name))
  );
};

export async function applyClassOperation(database, options) {
  const { subjectId, destinationSemesterId, operation, incomingName, existingSubjectId, existingName } = options;
  if (!['rename', 'move', 'duplicate'].includes(operation)) throw new Error('Unsupported class operation.');

  const tables = [database.subjects, database.sessions];
  if (shouldQueue(database)) tables.push(database.syncOutbox, database.semesters);
  return protectedWrite(database, tables, async () => {
    const [source, subjects] = await Promise.all([database.subjects.get(subjectId), database.subjects.toArray()]);
    if (!source) throw new Error('The class no longer exists.');
    const targetSemesterId = operation === 'rename' ? source.semesterId : destinationSemesterId;
    const ignoredIds = [operation === 'duplicate' ? null : source.id, existingSubjectId].filter(id => id != null);
    const incomingValidation = validateUniqueClassName(subjects, targetSemesterId, incomingName, ignoredIds);
    if (!incomingValidation.valid) throw new Error(incomingValidation.error);

    let existing = null;
    let cleanExistingName = null;
    if (existingSubjectId != null) {
      existing = subjects.find(subject => subject.id === existingSubjectId);
      if (!existing || existing.semesterId !== targetSemesterId || existing.id === source.id) throw new Error('The conflicting class no longer exists.');
      const existingValidation = validateUniqueClassName(subjects, targetSemesterId, existingName, [existing.id, operation === 'duplicate' ? null : source.id].filter(id => id != null));
      if (!existingValidation.valid || classNameKey(existingValidation.name) === classNameKey(incomingValidation.name)) {
        throw new Error(!existingValidation.valid ? existingValidation.error : 'The two resulting class names must be different.');
      }
      cleanExistingName = existingValidation.name;
    }

    if (existing) {
      const existingSessions = await linkedSessions(database, existing);
      await database.subjects.update(existing.id, { name: cleanExistingName, updatedAt: new Date().toISOString() });
      await existingSessions.modify({ subject: cleanExistingName, subjectId: existing.id });
      await queue(database, 'subjects', withMetadata('subjects', { ...existing, name: cleanExistingName, id: existing.id }));
      await queueSessions(database, existingSessions);
    }

    if (operation === 'duplicate') {
      const copy = { ...source, name: incomingValidation.name, semesterId: targetSemesterId };
      delete copy.id; delete copy._sync;
      const copyRecord = withMetadata('subjects', { ...copy, stableId: createStableId() });
      const newId = await database.subjects.add(copyRecord);
      await queue(database, 'subjects', { ...copyRecord, id: newId });
      return { operation, subjectId: newId };
    }

    const sourceSessions = await linkedSessions(database, source);
    await database.subjects.update(source.id, { name: incomingValidation.name, semesterId: targetSemesterId, updatedAt: new Date().toISOString() });
    await sourceSessions.modify({
      subject: incomingValidation.name,
      subjectId: source.id,
      semesterId: targetSemesterId
    });
    await queueSessions(database, sourceSessions);
    const updatedSource = await database.subjects.get(source.id);
    await queue(database, 'subjects', updatedSource);
    return { operation, subjectId: source.id };
  });
}
