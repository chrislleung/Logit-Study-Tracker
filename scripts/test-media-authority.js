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
const media=(session,action,args={})=>rpc(session,'media',{action,args});
const gateway=(session,ticket,operation,body)=>fetch(url+'/functions/v1/logit-media?ticket='+ticket+'&operation='+operation,{
  method:'POST',headers:{apikey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/octet-stream'},body
});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main() {
  const user=credentials();
  const a=await request('/auth/v1/signup',null,user);
  const b=await request('/auth/v1/token?grant_type=password',null,user);
  const other=await request('/auth/v1/signup',null,credentials());
  const source=await register(a),recipient=await register(b);
  await register(other);
  const bytes=Buffer.from('%PDF-1.4 isolated authority fixture');
  const digest=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const files=Array.from({length:6},()=>({source,media_id:randomUUID(),bytes:bytes.length,filename:'fixture.pdf',digest}));
  await assert.rejects(media(a,'publish',{...files[0],filename:'../file.pdf'}));
  await assert.rejects(media(a,'publish',{...files[0],subject_key:'missing-subject'}));
  for (const f of files) await media(a,'publish',f);
  assert.equal((await media(other,'list')).files.length,0);
  await assert.rejects(media(other,'request',files[0]));
  const queued=await media(b,'request',files[0]);
  assert.match(queued,/^[a-f0-9-]{36}$/);
  assert.equal((await media(b,'list')).tickets[0].waiting,true);
  sql("update logit_private.waiting set created_at=now()-interval '2 days' where id='"+queued+"'");
  assert.equal((await gateway(a,queued,'upload',bytes)).status,403);
  await media(a,'list');
  const promoted=(await media(b,'list')).tickets[0];
  assert.notEqual(promoted.id,queued);
  assert.equal(promoted.status,'requested');
  console.log('PASS two-day waiting request without Storage permission, promoted on source return');
  const results=await Promise.allSettled(files.map(f=>media(b,'request',f)));
  const ids=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
  assert.equal(ids.length,4);
  for (const id of ids) assert.match(id,/^[a-f0-9-]{36}$/);
  const [id,expired,revoked,cancelled]=ids;
  assert.match(a.user.id,/^[a-f0-9-]{36}$/);
  const object=t=>a.user.id+'/'+t;
  const exists=t=>sql("select count(*) from storage.objects where bucket_id='logit-temporary' and name='"+object(t)+"'")==='1';
  assert.equal((await gateway(b,id,'upload',bytes)).status,403);
  assert.equal((await gateway(a,id,'upload',Buffer.alloc(bytes.length))).status,422);
  assert.equal((await gateway(a,id,'upload',bytes)).status,204);
  assert.ok(exists(id));
  assert.ok(Number(sql("select sum(bytes) from logit_private.media_usage where owner='"+a.user.id+"'"))>=bytes.length);
  // Model capacity held by an earlier in-flight write for this synthetic account only.
  const lease=object(randomUUID());
  sql("insert into logit_private.upload_reservations values('"+a.user.id+"','"+lease+"',16777216,now()+interval '1 minute')");
  assert.equal((await gateway(a,expired,'upload',bytes)).status,403);
  sql("delete from logit_private.upload_reservations where path='"+lease+"'");
  console.log('PASS metering and reservation enforcement');
  assert.equal((await gateway(other,id,'download')).status,403);
  assert.equal((await gateway(a,id,'download')).status,403);
  assert.equal((await gateway(other,id,'cleanup')).status,403);
  await assert.rejects(request('/storage/v1/object/sign/logit-temporary/'+object(id),b,{expiresIn:7200}));
  assert.deepEqual(Buffer.from(await (await gateway(b,id,'download')).arrayBuffer()),bytes);
  await assert.rejects(media(a,'received',{id,digest}));
  await assert.rejects(media(b,'received',{id,digest:'invalid'}));
  for (let i=0;i<2;i++) assert.ok(await media(b,'received',{id,digest}));
  assert.equal((await gateway(b,id,'download')).status,403);
  assert.equal((await gateway(b,id,'cleanup')).status,204);
  assert.ok(!exists(id));
  for (const t of [expired,revoked,cancelled]) assert.equal((await gateway(a,t,'upload',bytes)).status,204);
  const clock="select extract(epoch from expires_at-created_at)::int from logit_private.transfers where id='"+expired+"'";
  assert.equal(sql(clock),'3600');
  const deadline="select expires_at from logit_private.transfers where id='"+expired+"'";
  const before=sql(deadline);
  assert.equal((await gateway(a,expired,'upload',bytes)).status,204);
  assert.equal(sql(deadline),before);
  sql("update logit_private.transfers set created_at=now()-interval '61 minutes',expires_at=now()-interval '1 minute' where id='"+expired+"'");
  assert.equal((await gateway(b,expired,'download')).status,403);
  assert.equal((await gateway(a,expired,'upload',bytes)).status,403);
  await media(b,'cancel',{id:cancelled});
  assert.equal((await gateway(b,cancelled,'download')).status,403);
  await rpc(a,'revoke_device',{p_device_id:recipient});
  assert.equal((await gateway(b,revoked,'download')).status,403);
  assert.equal((await gateway(a,revoked,'upload',bytes)).status,403);
  await assert.rejects(media(b,'list'));
  console.log('PASS concurrent quota, hash rejection, account/device authority, acknowledgment, private deletion, cancellation and fixed expiry');
  // Simulate worker loss after selection and before the Storage delete call.
  // Only use an object owned by this disposable fixture.
  const admin=process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.ok(admin);
  const orphan=randomUUID();
  const write=await fetch(url+'/storage/v1/object/logit-temporary/'+object(orphan),{
    method:'POST',headers:{apikey:admin,Authorization:'Bearer '+admin,'Content-Type':'application/octet-stream'},body:bytes
  });
  assert.ok(write.ok);
  const token=randomUUID();
  const abandoned=JSON.parse(sql("insert into logit_private.cleanups(token) values('"+token+"'); select public.logit_cleanup_batch('"+token+"')").split('\n').at(-1));
  assert.ok(abandoned.includes(object(orphan)));
  assert.ok(exists(orphan));
  assert.equal((await gateway(a,orphan,'download')).status,403);
  const cleanup=[expired,revoked,cancelled,orphan];
  const until=Date.now()+90000;
  while (Date.now()<until && cleanup.some(exists)) await wait(4000);
  for (const t of cleanup) assert.ok(!exists(t));
  console.log('PASS independent scheduled retry after lost batch and deletion of orphan, expired, revoked and cancelled objects');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
