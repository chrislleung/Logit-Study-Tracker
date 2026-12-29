const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const PORT = 43891;
const lifetime = 5 * 60 * 1000;
const random = () => crypto.randomBytes(32).toString('base64url');

function createDesktopAuth({config, directory, storage, openExternal, request = fetch, now = Date.now, currentSession}) {
  const file = path.join(directory,'oauth-pending.bin');
  let server, timeout, pending, outcome;
  function clear() {
    clearTimeout(timeout);
    if (server) server.close();
    server = null;
    pending = null;
    fs.rmSync(file,{force:true});
  }
  function cancel() {
    clear();
    outcome = {error:'Authentication cancelled'};
  }
  function persist(flow) {
    if (!storage.isEncryptionAvailable()) throw new Error('Secure storage unavailable');
    fs.writeFileSync(file+'.tmp',storage.encryptString(JSON.stringify(flow)),{mode:0o600});
    fs.renameSync(file+'.tmp',file);
  }
  async function handle(req,res) {
    const reply = (status,text) => {
      res.writeHead(status,{'Content-Type':'text/plain','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Connection':'close'});
      res.end(text);
    };
    const flow = pending;
    if (!flow || flow.used || flow.until <= now() || req.method !== 'GET' ||
        req.headers.host !== HOST+':'+PORT || req.url.split('?')[0] !== '/auth/'+flow.state ||
        req.url.length > 4096 || req.url.includes('#')) return reply(400,'Invalid or expired request.');
    const query = new URLSearchParams(req.url.split('?').slice(1).join('?'));
    if (query.has('error')) { cancel(); return reply(400,'Sign-in cancelled.'); }
    const code = query.get('code');
    if (query.getAll('code').length !== 1 || !/^[A-Za-z0-9_-]{16,256}$/.test(code)) return reply(400,'Invalid code.');
    flow.used = true;
    fs.rmSync(file,{force:true});
    try {
      const response = await request(config.url+'/auth/v1/token?grant_type=pkce',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{apikey:config.anonKey,'Content-Type':'application/json'},
        body:JSON.stringify({auth_code:code,code_verifier:flow.verifier})
      });
      if (!response.ok) throw new Error();
      const session = await response.json();
      const active=currentSession();
      if (pending !== flow || now() >= flow.until || !session.access_token || !session.user?.id ||
          (!flow.owner && active) || (flow.owner && (session.user.id !== flow.owner ||
            active?.user?.id !== flow.owner || !session.user.identities?.some(i=>i.provider==='google')))) throw new Error();
      delete session.provider_token;
      delete session.provider_refresh_token;
      outcome = {session,linked:!!flow.owner};
      reply(200,'Sign-in complete. Return to Logit.');
    } catch {
      if (pending === flow) outcome = {error:'Sign-in failed. Please start again.'};
      reply(400,'Sign-in failed. Return to Logit.');
    } finally { if (pending === flow) clear(); }
  }
  async function listen(flow) {
    if (!config || flow.url !== config.url || !Number.isSafeInteger(flow.until) ||
        flow.until <= now() || flow.until > now()+lifetime || flow.owner!==currentSession()?.user?.id ||
        ![flow.state,flow.verifier].every(value=>typeof value==='string' && /^[\w-]{43}$/.test(value))) {
      clear(); throw new Error('Sign-in expired');
    }
    pending = flow;
    server = http.createServer((req,res) => handle(req,res).catch(() => res.destroy()));
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen(PORT,HOST,resolve);
    });
    timeout = setTimeout(() => {clear();outcome={error:'Sign-in expired'};},flow.until-now());
  }
  async function start(link=false) {
    if (!config || pending) throw new Error('Google authentication unavailable or already pending');
    const session = currentSession();
    if (!!session !== link) throw new Error('Account state changed');
    const flow = {url:config.url,state:random(),verifier:random(),until:now()+lifetime,owner:session?.user.id};
    outcome = null;
    try {
      persist(flow);
      await listen(flow);
      const params = new URLSearchParams({provider:'google',redirect_to:'http://'+HOST+':'+PORT+'/auth/'+flow.state,
        code_challenge:crypto.createHash('sha256').update(flow.verifier).digest('base64url'),code_challenge_method:'s256'});
      let url = config.url+'/auth/v1/authorize?'+params;
      if (link) {
        const response = await request(config.url+'/auth/v1/user/identities/authorize?'+params+'&skip_http_redirect=true',{
          headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token},redirect:'error',signal:AbortSignal.timeout(15000)
        });
        if (!response.ok) throw new Error();
        url = (await response.json()).url;
        const target=new URL(url);
        if (target.origin !== 'https://accounts.google.com' || target.username || target.password ||
            currentSession()?.user?.id!==flow.owner) throw new Error();
      }
      if (flow === pending) await openExternal(url);
    } catch { clear(); throw new Error('Unable to start browser authentication'); }
  }
  async function resume() {
    if (!fs.existsSync(file)) return;
    try { await listen(JSON.parse(storage.decryptString(fs.readFileSync(file)))); }
    catch { clear(); outcome={error:'Previous sign-in expired. Please start again.'}; }
  }
  function poll() {
    const result = outcome || {pending:!!pending};
    outcome = null;
    return result;
  }
  return {start,cancel,resume,poll};
}
module.exports = {createDesktopAuth};
