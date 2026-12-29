import Dexie from 'dexie';
import { workspaceName } from './profile';

const unlockedKeys = new WeakMap();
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

function runtimeSessionId() {
  return bytesToBase64(randomBytes(18));
}

async function importAesKey(raw) {
  return cryptoApi().subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptJson(value, rawKey, context = '') {
  const iv = randomBytes(12);
  const key = await importAesKey(rawKey);
  const ciphertext = await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encodeText(context) }, key, encodeText(JSON.stringify(value)));
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) };
}

export async function decryptJson(envelope, rawKey, context = '') {
  try {
    const key = await importAesKey(rawKey);
    const plaintext = await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(envelope.iv), additionalData: encodeText(context) }, key, base64ToBytes(envelope.ciphertext));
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

export async function wrapWorkspaceKey(rawKey, pin, accountId) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await derivePinKey(pin, salt);
  const wrapped = await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encodeText(`logit-workspace-key:${accountId}`) }, key, rawKey);
  return { salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(wrapped)) };
}

export async function unwrapWorkspaceKey(wrapped, pin, accountId) {
  try {
    const key = await derivePinKey(pin, base64ToBytes(wrapped.salt));
    return new Uint8Array(await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(wrapped.iv), additionalData: encodeText(`logit-workspace-key:${accountId}`) }, key, base64ToBytes(wrapped.ciphertext)));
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

export async function initializeWorkspaceEncryption(database, accountId, pin = null, importing = false) {
  if (!accountId) throw new Error('An account identity is required to initialize workspace encryption');
  let rawKey = await loadWrappedKey(accountId);
  let vault = await getVault(database);
  if (!rawKey && pin && vault?.offlineWrap) rawKey = await unwrapWorkspaceKey(vault.offlineWrap, pin, accountId);
  if (!rawKey) {
    if (vault) throw new Error('Existing workspace key unavailable');
    rawKey = randomBytes(32);
    await saveWrappedKey(accountId, rawKey);
  }
  if (!vault) {
    const payload = await readRows(database);
    const workspaceId = workspaceName(undefined, accountId);
    const encrypted = await encryptJson(payload, rawKey, workspaceId);
    vault = { workspaceId, importing, version: 1, ...encrypted, offlineWrap: null, lockedAt: null, runtimeState: 'open', schemaVersion: 5 };
    await putVault(database, vault);
  } else if (vault.runtimeState === 'open') {
    if (vault.workspaceId !== workspaceName(undefined, accountId)) throw new Error('Workspace mismatch');
    const recovered = await decryptJson(vault, rawKey, vault.workspaceId);
    if (!vault.projection) {
      const legacy = await readRows(database);
      if (JSON.stringify(legacy)!==JSON.stringify(recovered)) {
        const id='legacy-review:'+runtimeSessionId();
        const encrypted=await encryptJson(legacy,rawKey,vault.workspaceId+':'+id);
        await database.workspaceVault.add({id,...encrypted});
        const check=await decryptJson(await database.workspaceVault.get(id),rawKey,vault.workspaceId+':'+id);
        if (JSON.stringify(check)!==JSON.stringify(legacy)) throw new Error('Could not verify legacy recovery copy');
      }
    }
    // A previous renderer may have terminated without running sign-out or
    // page-unload cleanup. The encrypted snapshot is authoritative for
    // recovery; never expose the stale plaintext tables in that case.
    await database.transaction('rw', ...WORKSPACE_DATA_TABLES.map(name => database[name]), database.workspaceVault, async () => {
      for (const tableName of WORKSPACE_DATA_TABLES) await database[tableName].clear();
      await putVault(database, { ...vault, lockedAt: new Date().toISOString(), runtimeState: 'closed' });
    });
    vault = await getVault(database);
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
  if (!rawKey && pin && vault.offlineWrap) rawKey = await unwrapWorkspaceKey(vault.offlineWrap, pin, accountId);
  if (!rawKey) throw new Error('Workspace is locked; authenticate or provide the configured offline unlock credential');
  if (vault.workspaceId !== workspaceName(undefined, accountId)) throw new Error('Workspace mismatch');
  const rows = await decryptJson(vault, rawKey, vault.workspaceId);
  if (!database.privateIndexes) throw new Error('Private indexes unavailable');
  database.privateIndexes.enable();
  await database.transaction('rw', database.workspaceVault, ...WORKSPACE_DATA_TABLES.map(name => database[name]), async () => {
    await writeRows(database, rows);
    await putVault(database,{...vault,projection:1,lockedAt:null,runtimeState:'open',runtimeSessionId:runtimeSessionId()});
  });
  unlockedKeys.set(database,rawKey);
  database.__logitWorkspaceLocked = false;
  database.__logitWorkspaceAccountId = accountId;
  return { unlocked: true, offlineUnlockEnabled: Boolean(vault.offlineWrap) };
}

export async function lockWorkspace(database, accountId, { disableOfflineUnlock = false, pin = null } = {}) {
  if (!accountId || database.__logitWorkspaceAccountId !== accountId) throw new Error('Workspace account mismatch');
  const existing = await getVault(database);
  const rawKey = unlockedKeys.get(database) || (await loadWrappedKey(accountId)) || (pin && existing?.offlineWrap ? await unwrapWorkspaceKey(existing.offlineWrap, pin, accountId) : null);
  if (!rawKey) throw new Error('Workspace key is unavailable; refusing to transform workspace data');
  await database.transaction('rw', database.workspaceVault, ...WORKSPACE_DATA_TABLES.map(name => database[name]), async () => {
    const payload = await readRows(database);
    const encrypted = await Dexie.waitFor(encryptJson(payload, rawKey, workspaceName(undefined, accountId)));
    await putVault(database, { ...(existing || {}), workspaceId: workspaceName(undefined, accountId), version: 1, ...encrypted, offlineWrap: disableOfflineUnlock ? null : existing?.offlineWrap || null, lockedAt: new Date().toISOString(), runtimeState: 'closed', schemaVersion: 5 });
    for (const tableName of WORKSPACE_DATA_TABLES) await database[tableName].clear();
  });
  database.privateIndexes.clear();
  unlockedKeys.delete(database);
  database.__logitWorkspaceLocked = true;
  return { locked: true, offlineUnlockEnabled: Boolean(!disableOfflineUnlock && existing?.offlineWrap) };
}

// Keep Web Crypto inside the Dexie commit boundary. A failed snapshot aborts
// the academic write, its queue changes and any cursor advancement together.
export async function protectedWrite(database, tables, action) {
  const account = database.__logitWorkspaceAccountId;
  if (isWorkspaceLocked(database)) throw new Error('Workspace is locked');
  if (!account) return database.transaction('rw', ...tables, action);
  const key = unlockedKeys.get(database) || await loadWrappedKey(account);
  if (!key) throw new Error('Workspace key unavailable');
  return database.transaction('rw', database.workspaceVault, ...WORKSPACE_DATA_TABLES.map(name => database[name]), async () => {
    const vault = await getVault(database);
    if (!vault || vault.lockedAt || vault.workspaceId !== workspaceName(undefined, account)) throw new Error('Workspace is locked');
    const result = await action();
    const rows = await readRows(database);
    const encrypted = await Dexie.waitFor(encryptJson(rows, key, vault.workspaceId));
    await putVault(database, { ...await getVault(database), ...encrypted, runtimeState: 'open' });
    return result;
  });
}

export async function readWorkspaceBackup(database,id) {
  if (!['guest-before-import','before-merge','manual-backup','development-backup'].includes(id)) throw new Error('Unknown backup');
  const key=unlockedKeys.get(database);
  if (!key) throw new Error('Unlock before reading a backup');
  const envelope=await database.workspaceVault.get(id);
  if (!envelope) throw new Error('No saved backup in this slot');
  const context=workspaceName(undefined,database.__logitWorkspaceAccountId)+':'+id;
  return Dexie.waitFor(decryptJson(envelope,key,context));
}

export async function backupGuest(database,backup,id='guest-before-import') {
  const key=unlockedKeys.get(database);
  if (!key) throw new Error('Unlock before creating a migration backup');
  const context=workspaceName(undefined,database.__logitWorkspaceAccountId)+':'+id;
  const envelope=await Dexie.waitFor(encryptJson(backup,key,context));
  await database.workspaceVault.put({id,...envelope});
  const copy=await readWorkspaceBackup(database,id);
  if (JSON.stringify(copy)!==JSON.stringify(backup)) throw new Error('Migration backup verification failed');
}

export async function persistWorkspaceSnapshot(database) {
  if (isWorkspaceLocked(database) || !database.__logitWorkspaceAccountId) return false;
  return protectedWrite(database, [], async () => true);
}

export async function enableOfflineUnlock(database, accountId, pin) {
  const rawKey = await loadWrappedKey(accountId);
  if (!rawKey) throw new Error('Authenticate before enabling offline unlock');
  const vault = await getVault(database);
  if (!vault) throw new Error('Workspace encryption has not been initialized');
  const offlineWrap = await wrapWorkspaceKey(rawKey, pin, accountId);
  // Only patch the wrap. A snapshot may have committed during key derivation.
  if (!await database.workspaceVault.update(VAULT_KEY, { offlineWrap })) throw new Error('Workspace vault unavailable');
  return { enabled: true };
}

export async function disableOfflineUnlock(database, accountId) {
  const vault = await getVault(database);
  if (vault && vault.workspaceId === workspaceName(undefined,accountId)) await database.workspaceVault.update(VAULT_KEY,{offlineWrap:null});
  return { enabled: false };
}

export async function getWorkspaceSecurityStatus(database) {
  const vault = await getVault(database);
  return { encrypted: Boolean(vault), locked: isWorkspaceLocked(database), offlineUnlockEnabled: Boolean(vault?.offlineWrap), schemaVersion: vault?.schemaVersion || null };
}

export async function readPrivateAsset(database,id) {
  const key=unlockedKeys.get(database);
  if (!key) throw new Error('Workspace is locked');
  const envelope=await database.workspaceVault.get('asset:'+id);
  if (!envelope) return null;
  return Dexie.waitFor(decryptJson(envelope,key,workspaceName(undefined,database.__logitWorkspaceAccountId)+':asset:'+id));
}

export async function storePrivateAsset(database,id,value) {
  const key=unlockedKeys.get(database);
  if (!key) throw new Error('Workspace is locked');
  const context=workspaceName(undefined,database.__logitWorkspaceAccountId)+':asset:'+id;
  return database.transaction('rw',database.workspaceVault,async ()=>{
    const vault=await getVault(database);
    if (!vault || vault.lockedAt || unlockedKeys.get(database)!==key) throw new Error('Workspace is locked');
    const encrypted=await Dexie.waitFor(encryptJson(value,key,context));
    await database.workspaceVault.put({id:'asset:'+id,...encrypted});
    const persisted=await database.workspaceVault.get('asset:'+id);
    const copy=await Dexie.waitFor(decryptJson(persisted,key,context));
    if (JSON.stringify(copy)!==JSON.stringify(value)) throw new Error('Private asset verification failed');
  });
}

export async function deletePrivateDocument(database,id) {
  await database.transaction('rw',database.workspaceVault,async ()=>{
    const vault=await getVault(database);
    if (!vault || vault.lockedAt || !unlockedKeys.has(database)) throw new Error('Workspace is locked');
    await database.workspaceVault.delete('asset:document:'+id);
  });
}

export async function loadPreferences(database,account) {
  if (!account) return window.localStorage;
  const values = await readPrivateAsset(database,'preferences') || {};
  let queued=false;
  function save() {
    if (queued) return;
    queued=true;
    Promise.resolve().then(async ()=>{
      queued=false;
      try { await storePrivateAsset(database,'preferences',{...values}); }
      catch { window.dispatchEvent(new Event('logit-preference-failure')); }
    });
  }
  return {
    getItem:key=>values[key] ?? null,
    setItem(key,value) {
      if (values[key]===String(value)) return;
      values[key]=String(value);save();
    },
    removeItem(key) { if (key in values) { delete values[key];save(); } }
  };
}
