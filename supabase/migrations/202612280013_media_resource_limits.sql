-- Deployment defaults. Administrators can adjust them without a desktop update.
create table logit_private.media_limits(
  singleton boolean primary key default true check(singleton),
  max_object bigint not null default 8388608 check(max_object between 1 and 8388608),
  max_storage bigint not null default 16777216 check(max_storage>=0),
  max_daily bigint not null default 134217728 check(max_daily>=0),
  max_monthly bigint not null default 1073741824 check(max_monthly>=0),
  requests_per_minute integer not null default 60 check(requests_per_minute>=1)
);
insert into logit_private.media_limits default values;
create table logit_private.media_usage(
  owner uuid not null references auth.users on delete cascade,
  minute timestamptz not null, bytes bigint not null, calls integer not null,
  primary key(owner,minute)
);
create table logit_private.upload_reservations(
  owner uuid not null references auth.users on delete cascade,
  path text primary key, bytes integer not null, lease_until timestamptz not null
);
create table logit_private.capacity_alerts(
  owner uuid not null references auth.users on delete cascade,
  metric text not null, day date not null default current_date,
  primary key(owner,metric,day)
);
revoke all on logit_private.media_usage,logit_private.media_limits,logit_private.upload_reservations,
  logit_private.capacity_alerts from public,authenticated,anon;

create function public.logit_storage_reserve(ticket uuid,operation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  limits logit_private.media_limits;
  item jsonb;
  cost bigint;
  occupied bigint;
  daily bigint;
  monthly bigint;
  recent bigint;
  key text;
  warning text;
begin
  if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7));
  item:=public.logit_storage_access(ticket,operation);
  if operation='cleanup' then return item; end if;
  select * into strict limits from logit_private.media_limits;
  key:=item->>'path';
  cost:=(item->>'bytes')::bigint;
  if cost>limits.max_object then raise exception 'File limit'; end if;
  if operation='download' and not (item->>'ready')::boolean then cost:=0; end if;
  if operation='upload' then
    if (item->>'ready')::boolean then return item; end if;
    -- Charge the union of physical objects and pending reservations. A
    -- cancelled/expired ticket still consumes space until Storage removes it.
    select coalesce(sum(bytes),0) into occupied from (
      select o.name,coalesce((o.metadata->>'size')::bigint,limits.max_object) bytes
        from storage.objects o where o.bucket_id='logit-temporary' and split_part(o.name,'/',1)=uid::text
      union all
      select r.path,r.bytes from logit_private.upload_reservations r
        where r.owner=uid and r.lease_until>clock_timestamp() and r.path<>key and not exists(
          select from storage.objects o where o.bucket_id='logit-temporary' and o.name=r.path)
    ) held;
    if occupied+cost>limits.max_storage then raise exception 'Temporary capacity unavailable'; end if;
    insert into logit_private.upload_reservations values(uid,key,cost,clock_timestamp()+interval '60 seconds')
      on conflict(path) do update set lease_until=excluded.lease_until;
  end if;
  select coalesce(sum(bytes) filter(where minute>=date_trunc('day',now())),0),
    coalesce(sum(bytes) filter(where minute>=date_trunc('month',now())),0),
    coalesce(sum(calls) filter(where minute>=date_trunc('minute',now())),0)
    into daily,monthly,recent from logit_private.media_usage
    where owner=uid and minute>=date_trunc('month',now());
  if daily+cost>limits.max_daily or monthly+cost>limits.max_monthly or recent>=limits.requests_per_minute
    then raise exception 'Bandwidth allowance exhausted'; end if;
  insert into logit_private.media_usage as usage values(uid,date_trunc('minute',now()),cost,1)
    on conflict(owner,minute) do update set bytes=usage.bytes+cost,calls=usage.calls+1;
  warning:=case when monthly+cost>=limits.max_monthly*0.8 then 'monthly'
    when daily+cost>=limits.max_daily*0.8 then 'daily'
    when occupied+cost>=limits.max_storage*0.8 then 'storage' end;
  if warning is not null then
    insert into logit_private.capacity_alerts(owner,metric) values(uid,warning) on conflict do nothing;
    if found then perform pg_notify('logit_capacity',warning); end if;
  end if;
  return item;
end $$;
revoke all on function public.logit_storage_reserve(uuid,text) from public,anon;
grant execute on function public.logit_storage_reserve(uuid,text) to authenticated;
select cron.schedule('logit-media-accounting','17 * * * *',
  $job$delete from logit_private.upload_reservations where lease_until<now();
  delete from logit_private.media_usage where minute<now()-interval '35 days';
  delete from logit_private.capacity_alerts where day<current_date-35;$job$);
