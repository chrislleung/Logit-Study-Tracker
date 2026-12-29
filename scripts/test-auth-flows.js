const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const url = process.env.REACT_APP_SUPABASE_URL;
const apikey = process.env.REACT_APP_SUPABASE_ANON_KEY;
assert.equal(url,'http://127.0.0.1:54321');
assert.ok(apikey);
async function request(path,session,data,method = data ? 'POST':'GET') {
  const result = await fetch(url+path,{method,headers:{apikey,'Content-Type':'application/json',
    ...(session && {Authorization:'Bearer '+session.access_token})},body:JSON.stringify(data)});
  const body = await result.text();
  if (!result.ok) throw new Error(path+' HTTP '+result.status);
  return body && JSON.parse(body);
}
const rpc = (session,name,data) => request('/rest/v1/rpc/logit_'+name,session,data);
const credentials = () => ({email:'device-'+randomUUID()+'@example.test',password:randomUUID()+'!A3'});
const register = session => rpc(session,'register_device',{p_device_key:randomUUID(),p_name:'Laptop',p_platform:'test'});
const read = session => request('/rest/v1/logit_records?select=record_id',session);
function totp(secret) {
  const bits=Array.from(secret.replace(/=+$/,''),c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('');
  const key=Buffer.from(bits.match(/.{8}/g).map(v=>parseInt(v,2)));
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest=require('node:crypto').createHmac('sha1',key).update(counter).digest();
  return String((digest.readUInt32BE(digest[19]&15)&0x7fffffff)%1000000).padStart(6,'0');
}
async function main() {
  const user=credentials();
  const signed=await request('/auth/v1/signup',null,user);
  const admin={access_token:process.env.SUPABASE_SERVICE_ROLE_KEY};
  for (const type of ['magiclink','recovery']) {
    const link=await request('/auth/v1/admin/generate_link',admin,{email:user.email,type});
    const body={type:type==='magiclink'?'email':'recovery',email:user.email,token:link.email_otp};
    const verified=await request('/auth/v1/verify',null,body);
    assert.equal(verified.user.id,signed.user.id);
    await assert.rejects(request('/auth/v1/verify',null,body),/HTTP 4/);
    if (type==='recovery') {
      user.password=randomUUID()+'!a5';
      await request('/auth/v1/user',verified,{password:user.password},'PUT');
    }
  }
  console.log('PASS passwordless verification, recovery, code reuse rejection and password change');
  const login=()=>request('/auth/v1/token?grant_type=password',null,user);
  const fresh=await login();
  await register(fresh);
  const enroll=()=>request('/auth/v1/factors',fresh,{factor_type:'totp',friendly_name:'Synthetic',issuer:'Logit'});
  const interrupted=await enroll();
  await request('/auth/v1/factors/'+interrupted.id,fresh,undefined,'DELETE');
  const factor=await enroll();
  const path='/auth/v1/factors/'+factor.id;
  const verify=async (session,code)=>{
    const challenge=await request(path+'/challenge',session,{});
    return request(path+'/verify',session,{challenge_id:challenge.id,code});
  };
  await assert.rejects(verify(fresh,totp(factor.totp.secret)==='000000'?'000001':'000000'),/HTTP 4/);
  const aal2=await verify(fresh,totp(factor.totp.secret));
  assert.equal(await rpc(aal2,'device_active',{}),true);
  const low=await login();
  await register(low);
  assert.equal(await rpc(low,'device_active',{}),false);
  await assert.rejects(rpc(low,'timer',{}),/403/);
  await assert.rejects(rpc(low,'media',{action:'list'}),/403/);
  await assert.rejects(rpc(low,'request_account_deletion',{}),/403/);
  assert.ok((await rpc(aal2,'media',{action:'list'})).device);
  await assert.rejects(request(path,low,undefined,'DELETE'),/HTTP 4/);
  await request(path,aal2,undefined,'DELETE');
  assert.equal(await rpc(low,'device_active',{}),true);
  console.log('PASS interrupted enrollment, TOTP rejection and verification, AAL1 sync denial and AAL2 removal');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
