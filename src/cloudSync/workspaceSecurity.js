import { workspaceName } from './profile';

const VAULT_KEY = 'workspace-vault';
export const WORKSPACE_DATA_TABLES = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries', 'syncOutbox', 'syncCheckpoints', 'syncConflicts', 'workspaceMeta'];
function encodeText(value) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(value);
  return Uint8Array.from(unescape(encodeURIComponent(value)), character => character.charCodeAt(0));
}

function decodeText(value) {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(value);
  return decodeURIComponent(escape(String.fromCharCode(...value)));
}

function cryptoApi() {
  if (typeof crypto === 'undefined' || !crypto.subtle) throw new Error('Web Crypto is unavailable; encrypted workspace access is disabled');
  return crypto;
}

function bytesToBase64(bytes) {
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

function randomBytes(length = 32) {
  const bytes = new Uint8Array(length);
  cryptoApi().getRandomValues(bytes);
  return bytes;
}

async function importAesKey(raw) {
  return cryptoApi().subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptJson(value, rawKey) {
  const iv = randomBytes(12);
  const key = await importAesKey(rawKey);
  const ciphertext = await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv }, key, encodeText(JSON.stringify(value)));
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) };
}

async function decryptJson(envelope, rawKey) {
  try {
    const key = await importAesKey(rawKey);
    const plaintext = await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(envelope.iv) }, key, base64ToBytes(envelope.ciphertext));
    return JSON.parse(decodeText(plaintext));
  } catch (error) {
    const safe = new Error('Encrypted workspace data is corrupt or the unlock credential is incorrect');
    safe.code = 'WORKSPACE_DECRYPT_FAILED';
    safe.cause = error;
    throw safe;
  }
}

async function derivePinKey(pin, salt) {
  if (typeof pin !== 'string' || pin.length < 8) throw new Error('Offline unlock credentials must contain at least 8 characters');
  const material = await cryptoApi().subtle.importKey('raw', encodeText(pin), 'PBKDF2', false, ['deriveKey']);
  return cryptoApi().subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function wrapWorkspaceKey(rawKey, pin) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await derivePinKey(pin, salt);
  const wrapped = await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv }, key, rawKey);
  return { salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(wrapped)) };
}

async function unwrapWorkspaceKey(wrapped, pin) {
  try {
    const key = await derivePinKey(pin, base64ToBytes(wrapped.salt));
    return new Uint8Array(await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(wrapped.iv) }, key, base64ToBytes(wrapped.ciphertext)));
  } catch (error) {
    const safe = new Error('Offline unlock credential was rejected');
    safe.code = 'WORKSPACE_UNLOCK_FAILED';
    safe.cause = error;
    throw safe;
  }
}

function desktop() {
  return typeof window !== 'undefined' ? window.logitDesktop : null;
}

async function loadWrappedKey(accountId) {
  const api = desktop();
  if (!api?.loadWorkspaceKey) return null;
  try {
    const encoded = await api.loadWorkspaceKey(accountId);
    return encoded ? base64ToBytes(encoded) : null;
  } catch { return null; }
}

async function saveWrappedKey(accountId, rawKey) {
  const api = desktop();
  if (!api?.saveWorkspaceKey) throw new Error('OS-backed workspace key storage is unavailable in this runtime');
  await api.saveWorkspaceKey(accountId, bytesToBase64(rawKey));
}

async function readRows(database) {
  const rows = {};
  for (const tableName of WORKSPACE_DATA_TABLES) rows[tableName] = await database[tableName].toArray();
  return rows;
}

async function writeRows(database, rows) {
  for (const tableName of WORKSPACE_DATA_TABLES) {
    await database[tableName].clear();
    if (rows[tableName]?.length) await database[tableName].bulkAdd(rows[tableName]);
  }
}

async function getVault(database) {
  return database.workspaceVault.get(VAULT_KEY);
}

async function putVault(database, vault) {
  await database.workspaceVault.put({ ...vault, id: VAULT_KEY, updatedAt: new Date().toISOString() });
}

export function isWorkspaceLocked(database) {
  return database.__logitWorkspaceLocked === true;
}

export async function initializeWorkspaceEncryption(database, accountId) {
  if (!accountId) throw new Error('An account identity is required to initialize workspace encryption');
  let rawKey = await loadWrappedKey(accountId);
  if (!rawKey) {
    rawKey = randomBytes(32);
    await saveWrappedKey(accountId, rawKey);
  }
  let vault = await getVault(database);
  if (!vault) {
    const payload = await readRows(database);
    const encrypted = await encryptJson(payload, rawKey);
    vault = { workspaceId: workspaceName(undefined, accountId), version: 1, ...encrypted, offlineWrap: null, lockedAt: null, schemaVersion: 5 };
    await putVault(database, vault);
  }
  database.__logitWorkspaceLocked = false;
  database.__logitWorkspaceAccountId = accountId;
  return { initialized: true, offlineUnlockEnabled: Boolean(vault.offlineWrap) };
}

export async function unlockWorkspace(database, accountId, pin = null) {
  if (!accountId) throw new Error('An account identity is required to unlock a workspace');
  const vault = await getVault(database);
  if (!vault) return initializeWorkspaceEncryption(database, accountId);
  let rawKey = await loadWrappedKey(accountId);
  if (!rawKey && pin && vault.offlineWrap) rawKey = await unwrapWorkspaceKey(vault.offlineWrap, pin);
  if (!rawKey) throw new Error('Workspace is locked; authenticate or provide the configured offline unlock credential');
  if (!vault.lockedAt) {
    database.__logitWorkspaceLocked = false;
    database.__logitWorkspaceAccountId = accountId;
    return { unlocked: true, offlineUnlockEnabled: Boolean(vault.offlineWrap) };
  }
  const rows = await decryptJson(vault, rawKey);
  await database.transaction('rw', ...WORKSPACE_DATA_TABLES.map(name => database[name]), async () => writeRows(database, rows));
  await putVault(database, { ...vault, lockedAt: null });
  database.__logitWorkspaceLocked = false;
  database.__logitWorkspaceAccountId = accountId;
  return { unlocked: true, offlineUnlockEnabled: Boolean(vault.offlineWrap) };
}

export async function lockWorkspace(database, accountId, { disableOfflineUnlock = false, pin = null } = {}) {
  if (!accountId) throw new Error('An account identity is required to lock a workspace');
  const existing = await getVault(database);
  const rawKey = (await loadWrappedKey(accountId)) || (pin && existing?.offlineWrap ? await unwrapWorkspaceKey(existing.offlineWrap, pin) : null);
  if (!rawKey) throw new Error('Workspace key is unavailable; refusing to transform workspace data');
  const payload = await readRows(database);
  const encrypted = await encryptJson(payload, rawKey);
  await database.transaction('rw', database.workspaceVault, ...WORKSPACE_DATA_TABLES.map(name => database[name]), async () => {
    await putVault(database, { ...(existing || {}), workspaceId: workspaceName(undefined, accountId), version: 1, ...encrypted, offlineWrap: disableOfflineUnlock ? null : existing?.offlineWrap || null, lockedAt: new Date().toISOString(), schemaVersion: 5 });
    for (const tableName of WORKSPACE_DATA_TABLES) await database[tableName].clear();
  });
  database.__logitWorkspaceLocked = true;
  return { locked: true, offlineUnlockEnabled: Boolean(!disableOfflineUnlock && existing?.offlineWrap) };
}

export async function enableOfflineUnlock(database, accountId, pin) {
  const rawKey = await loadWrappedKey(accountId);
  if (!rawKey) throw new Error('Authenticate before enabling offline unlock');
  const vault = await getVault(database);
  if (!vault) throw new Error('Workspace encryption has not been initialized');
  await putVault(database, { ...vault, offlineWrap: await wrapWorkspaceKey(rawKey, pin) });
  return { enabled: true };
}

export async function disableOfflineUnlock(database, accountId) {
  const vault = await getVault(database);
  if (vault) await putVault(database, { ...vault, offlineWrap: null });
  return { enabled: false };
}

export async function getWorkspaceSecurityStatus(database) {
  const vault = await getVault(database);
  return { encrypted: Boolean(vault), locked: isWorkspaceLocked(database), offlineUnlockEnabled: Boolean(vault?.offlineWrap), schemaVersion: vault?.schemaVersion || null };
}
