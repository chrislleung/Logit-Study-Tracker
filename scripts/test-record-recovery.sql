-- Local synthetic fixture. All data changes, including cleanup, roll back.
begin;
do $$
declare
  uid uuid := gen_random_uuid();
  sid uuid := gen_random_uuid();
  op uuid := gen_random_uuid();
  result record;
  deleted timestamptz;
begin
  insert into auth.users(id) values(uid);
  insert into auth.sessions(id,user_id,created_at,updated_at) values(sid,uid,now(),now());
  perform set_config('request.jwt.claim.sub',uid::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',uid,'session_id',sid)::text,true);
  perform public.logit_register_device('ignored','test','test',1);
  select * into result from public.logit_apply_mutation(op,'sessions','test','{"tag":"synthetic"}',null,'2000-01-01');
  assert result.accepted and result.record_version = 1;
  select deleted_at into deleted from public.logit_records where user_id=uid;
  assert deleted >= now();
  select * into result from public.logit_apply_mutation(op,'sessions','test','{}');
  assert result.accepted and result.record_version = 1;
  select * into result from public.logit_apply_mutation(gen_random_uuid(),'sessions','test','{}',1);
  assert not result.accepted;
  select * into result from public.logit_apply_mutation(gen_random_uuid(),'sessions','test','{"_restore":true}',1);
  assert result.accepted and result.record_version = 2;
  select * into result from public.logit_apply_mutation(gen_random_uuid(),'sessions','test','{"tag":"synthetic"}',2,now());
  assert result.accepted;
  update public.logit_records set deleted_at=now()-interval '720 hours' where user_id=uid;
  select * into result from public.logit_apply_mutation(gen_random_uuid(),'sessions','test','{"_restore":true}',3);
  assert not result.accepted;
  perform public.logit_purge_expired_tombstones();
  assert exists(select from public.logit_records where user_id=uid and version=4 and payload='{}' and deleted_at is not null);
  assert (select count(*) from public.logit_change_journal where user_id=uid)=4;
  select * into result from public.logit_apply_mutation(gen_random_uuid(),'sessions','test','{"tag":"old"}');
  assert not result.accepted;
  assert not has_table_privilege('authenticated','public.logit_records','UPDATE');
end; $$;
rollback;
