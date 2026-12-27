const PROFILE_PREFIX = 'logit-profile-v1';

export function getRuntimeProfile() {
  const explicit = typeof process !== 'undefined' ? process.env?.REACT_APP_LOGIT_PROFILE : undefined;
  return explicit || (typeof window !== 'undefined' && window.__LOGIT_PROFILE__) || 'guest';
}

export function workspaceName(profile = getRuntimeProfile(), accountId = null) {
  const safeProfile = String(profile).replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeAccount = accountId ? String(accountId).replace(/[^a-zA-Z0-9_-]/g, '_') : 'guest';
  return `${PROFILE_PREFIX}-${safeProfile}-${safeAccount}`;
}

export function profileStorageKey(key, profile = getRuntimeProfile(), accountId = null) {
  return `${workspaceName(profile, accountId)}:${key}`;
}

export function getProfileStorage(key, profile, accountId) {
  if (typeof localStorage === 'undefined') return null;
  return localStorage.getItem(profileStorageKey(key, profile, accountId));
}

export function setProfileStorage(key, value, profile, accountId) {
  if (typeof localStorage !== 'undefined') localStorage.setItem(profileStorageKey(key, profile, accountId), String(value));
}

