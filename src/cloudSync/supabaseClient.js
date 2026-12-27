const AUTH_PATH = '/auth/v1';
const REST_PATH = '/rest/v1';

export function getSupabaseConfig() {
  const url = process.env.REACT_APP_SUPABASE_URL;
  const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url: url.replace(/\/$/, ''), anonKey };
}

async function request(config, path, options = {}) {
  const response = await fetch(`${config.url}${path}`, {
    ...options,
    headers: { apikey: config.anonKey, 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const body = await response.text();
  let parsed = null;
  try { parsed = body ? JSON.parse(body) : null; } catch { parsed = body; }
  if (!response.ok) throw new Error(parsed?.msg || parsed?.message || parsed?.error_description || `Supabase request failed (${response.status})`);
  return parsed;
}

export function createSupabaseClient(config = getSupabaseConfig()) {
  if (!config) return null;
  return {
    config,
    async signUp(email, password) {
      return request(config, `${AUTH_PATH}/signup`, { method: 'POST', body: JSON.stringify({ email, password }) });
    },
    async signIn(email, password) {
      return request(config, `${AUTH_PATH}/token?grant_type=password`, { method: 'POST', body: JSON.stringify({ email, password }) });
    },
    async sendMagicLink(email) {
      return request(config, `${AUTH_PATH}/otp`, { method: 'POST', body: JSON.stringify({ email, create_user: true }) });
    },
    async resetPassword(email) {
      return request(config, `${AUTH_PATH}/recover`, { method: 'POST', body: JSON.stringify({ email }) });
    },
    async signOut(accessToken) {
      return request(config, `${AUTH_PATH}/logout`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } });
    },
    async applyMutation(session, operation) {
      return request(config, `${REST_PATH}/rpc/logit_apply_mutation`, {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          p_operation_id: operation.operationId,
          p_entity: operation.entity,
          p_record_id: operation.recordId,
          p_payload: operation.payload || {},
          p_base_version: operation.baseVersion,
          p_deleted_at: operation.type === 'delete' ? new Date().toISOString() : null
        })
      });
    },
    async pullJournal(session, cursor, limit = 100) {
      const query = cursor ? `?revision=gt.${encodeURIComponent(cursor)}&order=revision.asc&limit=${limit}` : `?order=revision.asc&limit=${limit}`;
      return request(config, `${REST_PATH}/logit_change_journal${query}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
    },
    async getRecord(session, entity, recordId) {
      const query = `?entity=eq.${encodeURIComponent(entity)}&record_id=eq.${encodeURIComponent(recordId)}&limit=1`;
      const rows = await request(config, `${REST_PATH}/logit_records${query}`, { headers: { Authorization: `Bearer ${session.access_token}` } });
      return rows?.[0] || null;
    }
  };
}

export function saveSession(session) {
  if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('logit-auth-session', JSON.stringify(session));
}

export function loadSession() {
  if (typeof sessionStorage === 'undefined') return null;
  try { return JSON.parse(sessionStorage.getItem('logit-auth-session') || 'null'); } catch { return null; }
}

export function clearSession() {
  if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('logit-auth-session');
}

