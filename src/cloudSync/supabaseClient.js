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
    cache:'no-store',
    headers: { apikey: config.anonKey, 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const body = await response.text();
  let parsed = null;
  try { parsed = body ? JSON.parse(body) : null; } catch { parsed = body; }
  if (!response.ok) {
    const error = new Error(parsed?.msg || parsed?.message || parsed?.error_description || `Supabase request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return parsed;
}

export function createSupabaseClient(config = getSupabaseConfig()) {
  if (!config) return null;
  const authenticated = (session,path,method='GET',data) => request(config,AUTH_PATH+path,{
    method,headers:{Authorization:'Bearer '+session.access_token},body:JSON.stringify(data)
  });
  const lifecycle=(session,name)=>request(config,REST_PATH+'/rpc/logit_'+name,{
    method:'POST',body:'{}',headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(15000)
  });
  return {
    config,
    deletionStatus:session=>lifecycle(session,'deletion_status'),
    requestDeletion:session=>lifecycle(session,'request_account_deletion'),
    recoverAccount:session=>lifecycle(session,'cancel_account_deletion'),
    user:session => authenticated(session,'/user'),
    updateUser:(session,data) => authenticated(session,'/user','PUT',data),
    verifyEmail:(email,token,type) => request(config,AUTH_PATH+'/verify',{method:'POST',body:JSON.stringify({email,token,type})}),
    enroll:session => authenticated(session,'/factors','POST',{factor_type:'totp',friendly_name:'Logit authenticator',issuer:'Logit'}),
    unenroll:(session,id) => authenticated(session,'/factors/'+encodeURIComponent(id),'DELETE'),
    async verifyFactor(session,id,code) {
      const base = '/factors/'+encodeURIComponent(id);
      const challenge = await authenticated(session,base+'/challenge','POST',{});
      return authenticated(session,base+'/verify','POST',{challenge_id:challenge.id,code});
    },
    async signUp(email, password) {
      return request(config, `${AUTH_PATH}/signup`, { method: 'POST', body: JSON.stringify({ email, password }) });
    },
    async signIn(email, password) {
      return request(config, `${AUTH_PATH}/token?grant_type=password`, { method: 'POST', body: JSON.stringify({ email, password }) });
    },
    async refreshSession(refreshToken) {
      return request(config, `${AUTH_PATH}/token?grant_type=refresh_token`, { method: 'POST', body: JSON.stringify({ refresh_token: refreshToken }) });
    },
    async sendMagicLink(email) {
      return request(config, `${AUTH_PATH}/otp`, { method: 'POST', body: JSON.stringify({ email, create_user: true }) });
    },
    async resetPassword(email) {
      return request(config, `${AUTH_PATH}/recover`, { method: 'POST', body: JSON.stringify({ email }) });
    },
    async signOut(accessToken) {
      return request(config, `${AUTH_PATH}/logout?scope=local`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` } });
    },
    timer:(session,command) => request(config,REST_PATH+'/rpc/logit_timer',{
      method:'POST',headers:{Authorization:'Bearer '+session.access_token},body:JSON.stringify(command),signal:AbortSignal.timeout(12000)
    }),
    async registerDevice(session) {
      return request(config, REST_PATH+'/rpc/logit_register_device', {
        method:'POST', headers:{Authorization:'Bearer '+session.access_token},
        body:JSON.stringify({p_device_key:'session',p_name:'Logit desktop',p_platform:navigator.platform || 'unknown'})
      });
    },
    async deviceActive(session) {
      return request(config, REST_PATH+'/rpc/logit_device_active', {
        method:'POST', headers:{Authorization:'Bearer '+session.access_token}, body:'{}'
      });
    },
    async devices(session) {
      return request(config, REST_PATH+'/logit_devices?select=id,name,platform,last_seen_at,revoked_at&order=last_seen_at.desc',
        {headers:{Authorization:'Bearer '+session.access_token}});
    },
    async revokeDevice(session,id) {
      return request(config, REST_PATH+'/rpc/logit_revoke_device', {
        method:'POST', headers:{Authorization:'Bearer '+session.access_token}, body:JSON.stringify({p_device_id:id})
      });
    },
    async applyMutation(session, operation) {
      return request(config, `${REST_PATH}/rpc/logit_apply_mutation`, {
        method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          p_operation_id: operation.operationId,
          p_entity: operation.entity,
          p_record_id: operation.recordId,
          p_payload: operation.type === 'restore' ? { ...operation.payload, _restore: true } : operation.payload || {},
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

let browserSession = null;

export async function saveSession(session) {
  if (typeof window !== 'undefined' && window.logitDesktop?.saveAuthSession) {
    await window.logitDesktop.saveAuthSession(session);
    return;
  }
  // Browser development has no OS credential vault. Keep sessions in memory
  // only; never silently downgrade to localStorage or sessionStorage.
  browserSession = session;
}

export async function loadSession() {
  if (typeof window !== 'undefined' && window.logitDesktop?.loadAuthSession) {
    try { return await window.logitDesktop.loadAuthSession(); } catch { return null; }
  }
  return browserSession;
}

export async function clearSession() {
  if (typeof window !== 'undefined' && window.logitDesktop?.clearAuthSession) {
    await window.logitDesktop.clearAuthSession();
    return;
  }
  browserSession = null;
}
