-- Clients have no Storage policies for this bucket and receive no signed URLs.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('logit-temporary','logit-temporary',false,8388608,array['application/octet-stream']);
create policy logit_gateway_only on storage.objects as restrictive for all to anon, authenticated
using(bucket_id<>'logit-temporary') with check(bucket_id<>'logit-temporary');

create function public.logit_storage_access(ticket uuid,operation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item logit_private.transfers;
  device uuid;
  object_key text;
begin
  select id into device from public.logit_devices where user_id=auth.uid()
    and device_key='session:'||(auth.jwt()->>'session_id') and revoked_at is null;
  select t.* into item from logit_private.transfers t
    join public.logit_devices s on s.id=t.source join public.logit_devices r on r.id=t.recipient
    where t.owner=auth.uid() and t.id=ticket and t.expires_at>clock_timestamp()
    and s.revoked_at is null and r.revoked_at is null
    and ((t.status='requested' and
          ((operation='upload' and t.source=device) or (operation='download' and t.recipient=device)))
      or (t.status='received' and operation='cleanup' and t.recipient=device));
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  object_key:=item.owner::text||'/'||item.id::text;
  return jsonb_build_object('path',object_key,'digest',item.digest,'bytes',item.bytes,'expires',item.expires_at,
    'ready',exists(select from storage.objects where bucket_id='logit-temporary' and name=object_key));
end $$;
revoke all on function public.logit_storage_access(uuid,text) from public,anon;
grant execute on function public.logit_storage_access(uuid,text) to authenticated;

-- Cron sends a single-use capability to the gateway. No Storage admin key in
-- pg_net, cron arguments, client code or migration files.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create table logit_private.cleanups(token uuid primary key,created_at timestamptz default now());
create function logit_private.schedule_cleanup() returns void
language plpgsql security definer set search_path='' as $$
declare
  endpoint text;
  anon text;
  capability uuid:=gen_random_uuid();
begin
  delete from logit_private.cleanups where created_at<now()-interval '5 minutes';
  delete from logit_private.transfers where expires_at<now()-interval '1 day';
  select decrypted_secret into endpoint from vault.decrypted_secrets where name='logit_cleanup_url';
  select decrypted_secret into anon from vault.decrypted_secrets where name='logit_cleanup_anon';
  if endpoint is null or anon is null then return; end if;
  insert into logit_private.cleanups(token) values(capability);
  perform net.http_post(url:=endpoint,headers:=jsonb_build_object('Content-Type','application/json',
    'Authorization','Bearer '||anon,'apikey',anon),body:=jsonb_build_object('cleanup',capability),timeout_milliseconds:=30000);
end $$;
revoke all on function logit_private.schedule_cleanup() from public,anon,authenticated;
select cron.schedule('logit-media-cleanup','* * * * *','select logit_private.schedule_cleanup()');

create function public.logit_cleanup_batch(capability uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  delete from logit_private.cleanups where token=capability and created_at>now()-interval '5 minutes';
  if not found then raise exception 'Invalid cleanup capability' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(name),'[]') from (
    select o.name from storage.objects o where o.bucket_id='logit-temporary'
      and not exists(select from logit_private.transfers t
        join public.logit_devices s on t.source=s.id join public.logit_devices r on t.recipient=r.id
        where t.owner::text||'/'||t.id::text=o.name and t.expires_at>clock_timestamp()
          and t.status='requested' and s.revoked_at is null and r.revoked_at is null)
    order by o.created_at limit 100
  ) batch);
end $$;
revoke all on function public.logit_cleanup_batch(uuid) from public,anon,authenticated;
grant execute on function public.logit_cleanup_batch(uuid) to service_role;
