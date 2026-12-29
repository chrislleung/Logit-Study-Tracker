-- Rows from the early prototype were client writable and are never purge
-- authority. Only requests made through the new RPC carry a session marker.
alter table public.logit_account_lifecycle add column requested_session uuid;
revoke all on public.logit_account_lifecycle from public,anon,authenticated;
drop policy "lifecycle owned by current user" on public.logit_account_lifecycle;
create function public.logit_deletion_status()
returns timestamptz language sql stable security definer set search_path='' as $$
  select recovery_until from public.logit_account_lifecycle where user_id=auth.uid() and requested_session is not null
$$;

create function logit_private.recent_sign_in()
returns timestamptz language plpgsql stable security definer set search_path='' as $$
declare signed_in timestamptz;
begin
  select s.created_at into signed_in from auth.sessions s where s.user_id=auth.uid()
    and s.id=(auth.jwt()->>'session_id')::uuid and s.created_at>now()-interval '5 minutes'
    and (s.not_after is null or s.not_after>now());
  if signed_in is null or (coalesce(auth.jwt()->>'aal','')<>'aal2' and
      exists(select from auth.mfa_factors where user_id=auth.uid() and status='verified'))
    then raise exception 'Sign in again and complete MFA' using errcode='42501'; end if;
  return signed_in;
end $$;
revoke all on function logit_private.recent_sign_in() from public,anon,authenticated;

create or replace function public.logit_device_active()
returns boolean language sql stable security definer set search_path='' as $$
  select public.logit_deletion_status() is null and
    exists(select from public.logit_devices d join auth.sessions s on d.user_id=s.user_id
      and d.device_key='session:'||s.id::text where d.user_id=auth.uid() and d.revoked_at is null
      and s.id=(auth.jwt()->>'session_id')::uuid and (s.not_after is null or s.not_after>now()))
    and (coalesce(auth.jwt()->>'aal','')='aal2' or not exists(
      select from auth.mfa_factors where user_id=auth.uid() and status='verified'))
$$;

alter function public.logit_register_device(text,text,text,integer) rename to logit_register_session;
revoke all on function public.logit_register_session(text,text,text,integer) from public,anon,authenticated;
create function public.logit_register_device(p_device_key text,p_name text,p_platform text,p_protocol_version integer default 1)
returns uuid language plpgsql security definer set search_path='' as $$
declare registered uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,7));
  registered:=public.logit_register_session(p_device_key,p_name,p_platform,p_protocol_version);
  if not public.logit_device_active() then raise exception 'Account access restricted' using errcode='42501'; end if;
  return registered;
end $$;

create or replace function public.logit_request_account_deletion()
returns timestamptz language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  sid uuid:=(auth.jwt()->>'session_id')::uuid;
  deadline timestamptz;
begin
  perform logit_private.recent_sign_in();
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7));
  select recovery_until into deadline from public.logit_account_lifecycle where user_id=uid and requested_session=sid;
  if found then return deadline; end if;
  if not public.logit_device_active() then raise exception 'Active device required' using errcode='42501'; end if;
  deadline:=now()+interval '720 hours';
  insert into public.logit_account_lifecycle(user_id,requested_session,deletion_requested_at,recovery_until)
    values(uid,sid,now(),deadline) on conflict(user_id) do update set requested_session=sid,
      deletion_requested_at=now(),recovery_until=deadline,updated_at=now();
  update public.logit_devices set revoked_at=now() where user_id=uid and revoked_at is null;
  update logit_private.transfers set status='cancelled',offer=null,answer=null where owner=uid and status='requested';
  delete from logit_private.waiting where owner=uid;
  delete from logit_private.media where owner=uid;
  return deadline;
end $$;

create or replace function public.logit_cancel_account_deletion()
returns boolean language plpgsql security definer set search_path='' as $$
declare signed_in timestamptz:=logit_private.recent_sign_in();
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,7));
  delete from public.logit_account_lifecycle where user_id=auth.uid() and requested_session is not null
    and requested_session<>(auth.jwt()->>'session_id')::uuid and signed_in>deletion_requested_at
    and recovery_until>clock_timestamp();
  return found;
end $$;
revoke all on function public.logit_deletion_status(),public.logit_register_device(text,text,text,integer),
  public.logit_request_account_deletion(),public.logit_cancel_account_deletion() from public,anon;
grant execute on function public.logit_deletion_status(),public.logit_register_device(text,text,text,integer),
  public.logit_request_account_deletion(),public.logit_cancel_account_deletion() to authenticated;

-- A separate one-time capability limits the worker to expired, confirmed rows.
create table logit_private.purge_jobs(token uuid primary key,issued timestamptz not null default now());
revoke all on logit_private.purge_jobs from public,anon,authenticated;
create function logit_private.schedule_purge() returns void
language plpgsql security definer set search_path='' as $$
declare endpoint text; anon text; capability uuid:=gen_random_uuid();
begin
  delete from logit_private.purge_jobs where issued<=now()-interval '5 minutes';
  if not exists(select from public.logit_account_lifecycle where requested_session is not null and recovery_until<=now()) then return; end if;
  select decrypted_secret into endpoint from vault.decrypted_secrets where name='logit_cleanup_url';
  select decrypted_secret into anon from vault.decrypted_secrets where name='logit_cleanup_anon';
  if endpoint is null or anon is null then return; end if;
  insert into logit_private.purge_jobs(token) values(capability);
  perform net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json',
    'Authorization','Bearer '||anon,'apikey',anon),body:=jsonb_build_object('purge',capability),timeout_milliseconds:=55000);
end $$;
revoke all on function logit_private.schedule_purge() from public,anon,authenticated;
create function public.logit_expired_accounts(capability uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  delete from logit_private.purge_jobs where token=capability and issued>now()-interval '5 minutes';
  if not found then raise exception 'Invalid purge capability' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(user_id),'[]') from (
    select user_id from public.logit_account_lifecycle where requested_session is not null and recovery_until<=now()
    order by recovery_until limit 20
  ) expired);
end $$;
revoke all on function public.logit_expired_accounts(uuid) from public,anon,authenticated;
grant execute on function public.logit_expired_accounts(uuid) to service_role;
select cron.schedule('logit-account-purge','*/5 * * * *','select logit_private.schedule_purge()');
