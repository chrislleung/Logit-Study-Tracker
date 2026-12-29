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

async function main(){
  const a=await request('/auth/v1/signup',null,credentials());
  await register(a);
  const uid=a.user.id;
  assert.match(uid,/^[a-f0-9-]{36}$/);
  const disabled=sql("select count(*) from pg_class where relkind='r' and relnamespace='logit_private'::regnamespace and (not relrowsecurity or has_table_privilege('authenticated',oid,'select,insert,update,delete') or has_table_privilege('anon',oid,'select,insert,update,delete'))");
  assert.equal(disabled,'0');
  const diagnostics=()=>sql("select count(*) from logit_private.diagnostics where owner='"+uid+"'");
  const event=event_name=>rpc(a,'diagnostic',{event_name});
  assert.equal(diagnostics(),'0');
  await event('app_open');await event('app_open');
  await assert.rejects(event('unsupported'));
  assert.equal(diagnostics(),'1');
  await event('erase');
  assert.equal(diagnostics(),'0');
  const op={p_operation_id:randomUUID(),p_entity:'subjects',p_record_id:randomUUID(),p_payload:{name:'fixture'}};
  await assert.rejects(rpc(a,'apply_mutation',{...op,p_payload:{name:'X'.repeat(262145)}}),/413/);
  sql("insert into logit_private.sync_usage values('"+uid+"',date_trunc('minute',now()),50000,1000)");
  await assert.rejects(rpc(a,'apply_mutation',op),/429/);
  assert.equal((await request('/rest/v1/logit_records',a)).length,0);
  sql("update logit_private.sync_usage set operations=40000,minute=date_trunc('minute',now())-interval '1 minute' where owner='"+uid+"'");
  assert.ok((await rpc(a,'apply_mutation',op))[0].accepted);
  assert.equal((await request('/rest/v1/logit_records',a)).length,1);
  assert.equal(sql("select count(*) from logit_private.capacity_alerts where owner='"+uid+"' and metric='structured'"),'1');
  console.log('PASS inactive privileges, RLS, diagnostics allowlist and deletion, limits, retry and capacity alert');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
