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
async function main() {
  const user = credentials();
  const a = await request('/auth/v1/signup',null,user);
  const b = await request('/auth/v1/token?grant_type=password',null,user);
  const other = await request('/auth/v1/signup',null,credentials());
  const idA = await register(a), idB = await register(b);
  assert.notEqual(idA,idB);
  assert.equal(idB,await register(b));
  await register(other);
  const mutation = {p_operation_id:randomUUID(),p_entity:'sessions',p_record_id:'test',p_payload:{tag:'synthetic'}};
  assert.ok((await rpc(a,'apply_mutation',mutation))[0].accepted);
  assert.equal((await read(b)).length,1);
  assert.deepEqual(await read(other),[]);
  assert.equal(await rpc(other,'revoke_device',{p_device_id:idA}),false);
  assert.equal(await rpc(a,'revoke_device',{p_device_id:idB}),true);
  assert.deepEqual(await read(b),[]);
  assert.deepEqual(await request('/rest/v1/logit_change_journal?select=revision',b),[]);
  await assert.rejects(register(b),/403/);
  await assert.rejects(rpc(b,'apply_mutation',mutation),/403/);
  await assert.rejects(rpc(b,'apply_authorized',mutation),/403|404/);
  await assert.rejects(request('/rest/v1/logit_devices?id=eq.'+idB,b,{revoked_at:null},'PATCH'),/403/);
  const refresh = await request('/auth/v1/token?grant_type=refresh_token',null,{refresh_token:b.refresh_token});
  await assert.rejects(register(refresh),/403/);
  assert.equal((await read(a)).length,1);
  console.log('PASS device binding, cross-account denial, revocation, direct writes, RPC, read isolation and refresh');
}
main().catch(error => {console.error(error.message);process.exitCode=1;});
