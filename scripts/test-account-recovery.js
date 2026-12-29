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
  if (!result.ok) throw new Error(path+' HTTP '+result.status+' '+(path.endsWith('logit_media')?JSON.parse(body).message:''));
  return body && JSON.parse(body);
}
const rpc = (session,name,data) => request('/rest/v1/rpc/logit_'+name,session,data);
const credentials = () => ({email:'device-'+randomUUID()+'@example.test',password:randomUUID()+'!A3'});
const register = session => rpc(session,'register_device',{p_device_key:randomUUID(),p_name:'Laptop',p_platform:'test'});

const {execFileSync}=require('node:child_process');
const sql=statement=>execFileSync('docker',['exec','supabase_db_logit-cloud-sync','psql','-U','postgres','-d','postgres','-At','-v','ON_ERROR_STOP=1','-c',statement],{encoding:'utf8'}).trim();

const signIn=details=>request('/auth/v1/token?grant_type=password',null,details);
async function main() {
  const credentialsA=credentials();
  const a=await request('/auth/v1/signup',null,credentialsA);
  const other=await request('/auth/v1/signup',null,credentials());
  const old=await signIn(credentialsA);
  const owner=a.user.id;
  assert.match(owner,/^[0-9a-f-]{36}$/);
  await register(a);await register(old);await register(other);
  const created={p_operation_id:randomUUID(),p_entity:'semesters',p_record_id:randomUUID(),p_payload:{name:'recovery fixture'}};
  assert.ok((await rpc(a,'apply_mutation',created))[0].accepted);
  const status=s=>rpc(s,'deletion_status',{});
  const remove=s=>rpc(s,'request_account_deletion',{});
  const recover=s=>rpc(s,'cancel_account_deletion',{});
  const deadline=await remove(a);
  assert.ok(Math.abs(Date.parse(deadline)-Date.now()-30*86400000)<60000);
  assert.equal(await remove(a),deadline);
  assert.equal(await status(a),deadline);
  assert.equal(await status(other),null);
  assert.equal(await recover(other),false);
  assert.equal(await recover(a),false);
  assert.equal(await recover(old),false);
  await assert.rejects(register(old),/403/);
  await assert.rejects(rpc(a,'media',{action:'list'}),/403/);
  await assert.rejects(rpc(other,'expired_accounts',{capability:randomUUID()}),/403|404/);
  assert.deepEqual(await request('/rest/v1/logit_records',a),[]);
  const fresh=await signIn(credentialsA);
  assert.equal(await recover(fresh),true);
  assert.equal(await recover(fresh),false);
  await register(fresh);
  assert.equal((await request('/rest/v1/logit_records',fresh)).length,1);
  await assert.rejects(register(a),/403/);
  console.log('PASS 30-day deadline, repeated requests, suspended access, fresh recovery and session revocation');
  await remove(fresh);
  const final=await signIn(credentialsA);
  sql("update public.logit_account_lifecycle set deletion_requested_at=now()-interval '31 days', recovery_until=now()-interval '1 day' where user_id='"+owner+"'");
  assert.equal(await recover(final),false);
  // Simulate an interrupted worker after consuming its single-use lease.
  const token=randomUUID();
  sql("insert into logit_private.purge_jobs(token) values('"+token+"')");
  assert.ok(JSON.parse(sql("select public.logit_expired_accounts('"+token+"')")).includes(owner));
  assert.throws(()=>sql("select public.logit_expired_accounts('"+token+"')"));
  sql('select logit_private.schedule_purge()');
  let pending=true;
  for (let i=0;i<40 && pending;i++) {
    await new Promise(r=>setTimeout(r,500));
    pending=sql("select count(*) from auth.users where id='"+owner+"'")!=='0';
  }
  assert.equal(pending,false);
  for (const table of ['auth.identities','auth.sessions','public.logit_records','public.logit_account_lifecycle','public.logit_devices','public.logit_change_journal'])
    assert.equal(sql("select count(*) from "+table+" where user_id='"+owner+"'"),'0');
  assert.ok(await rpc(other,'device_active',{}));
  await assert.rejects(signIn(credentialsA));
  console.log('PASS expiry, interruption, lease replay rejection, Admin deletion, cascade verification and isolation');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
