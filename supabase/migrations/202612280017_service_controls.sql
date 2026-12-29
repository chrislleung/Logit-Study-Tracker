-- Operational metering is separate from voluntary diagnostics.
create table logit_private.sync_limits(
  singleton boolean primary key default true check(singleton),
  payload_bytes integer not null default 262144 check(payload_bytes between 1 and 4194304),
  per_minute integer not null default 600 check(per_minute>0),
  per_day integer not null default 50000 check(per_day>0),
  monthly_bytes bigint not null default 268435456 check(monthly_bytes>0)
);
insert into logit_private.sync_limits default values;
create table logit_private.sync_usage(
  owner uuid not null references auth.users on delete cascade,
  minute timestamptz not null, operations bigint not null, bytes bigint not null,
  primary key(owner,minute)
);
create or replace function public.logit_apply_mutation(p_operation_id uuid,p_entity text,p_record_id text,p_payload jsonb,
  p_base_version bigint default null,p_deleted_at timestamptz default null)
returns table(accepted boolean,record_version bigint,journal_revision bigint)
language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  limits logit_private.sync_limits;
  cost bigint:=octet_length(coalesce(p_payload,'{}')::text);
  recent bigint;
  daily bigint;
  monthly bigint;
begin
  if not public.logit_device_active() then raise exception 'Device authorization required' using errcode='42501'; end if;
  select * into strict limits from logit_private.sync_limits;
  if cost>limits.payload_bytes or length(p_record_id)>200 or length(p_entity)>40
    or jsonb_typeof(p_payload)<>'object' then raise exception 'Structured operation exceeds limits' using errcode='PT413'; end if;
  -- Use the existing mutation lock to serialize admission and journal writes.
  perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
  select coalesce(sum(operations) filter(where minute>=date_trunc('minute',now())),0),
    coalesce(sum(operations) filter(where minute>=date_trunc('day',now())),0),coalesce(sum(bytes),0)
    into recent,daily,monthly from logit_private.sync_usage where owner=uid and minute>=date_trunc('month',now());
  if recent>=limits.per_minute or daily>=limits.per_day or monthly+cost>limits.monthly_bytes then
    raise exception 'Structured synchronization limit reached' using errcode='PT429'; end if;
  insert into logit_private.sync_usage as usage values(uid,date_trunc('minute',now()),1,cost)
    on conflict(owner,minute) do update set operations=usage.operations+1,bytes=usage.bytes+cost;
  if daily+1>=limits.per_day*0.8 or monthly+cost>=limits.monthly_bytes*0.8 then
    insert into logit_private.capacity_alerts(owner,metric) values(uid,'structured') on conflict do nothing;
    if found then perform pg_notify('logit_capacity','structured'); end if;
  end if;
  return query select * from public.logit_apply_authorized(p_operation_id,p_entity,p_record_id,p_payload,p_base_version,p_deleted_at);
end $$;

create table logit_private.diagnostics(
  owner uuid not null references auth.users on delete cascade,
  day date not null default current_date,
  event text not null check(event in ('app_open','sync_retry','direct_receipt','storage_receipt')),
  primary key(owner,day,event)
);
create function public.logit_diagnostic(event_name text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.logit_device_active() then raise exception 'Device required' using errcode='42501'; end if;
  if event_name='erase' then delete from logit_private.diagnostics where owner=auth.uid(); return; end if;
  insert into logit_private.diagnostics(owner,event) values(auth.uid(),event_name) on conflict do nothing;
end $$;
revoke all on function public.logit_diagnostic(text) from public,anon;
grant execute on function public.logit_diagnostic(text) to authenticated;
select cron.schedule('logit-service-retention','31 2 * * *',
  $job$delete from logit_private.diagnostics where day<current_date-29;
  delete from logit_private.sync_usage where minute<now()-interval '35 days';$job$);

-- Inactive, server-only structures. No entitlement grants access by default.
create table logit_private.entitlements(
  owner uuid primary key references auth.users on delete cascade,
  subscription text not null default 'inactive',
  permanent_bytes bigint not null default 0 check(permanent_bytes>=0),
  valid_until timestamptz, updated_at timestamptz not null default now()
);
create table logit_private.friend_requests(
  sender uuid references auth.users on delete cascade,
  recipient uuid references auth.users on delete cascade,
  created_at timestamptz not null default now(), primary key(sender,recipient), check(sender<>recipient)
);
create table logit_private.friendships(
  first_user uuid references auth.users on delete cascade,
  second_user uuid references auth.users on delete cascade,
  primary key(first_user,second_user), check(first_user<second_user)
);
create table logit_private.shared_courses(
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  course_record_id uuid not null references public.logit_records on delete cascade,
  unique(owner,course_record_id)
);
create table logit_private.course_memberships(
  course uuid references logit_private.shared_courses on delete cascade,
  member uuid references auth.users on delete cascade,
  role text not null check(role in ('owner','editor','reader')),primary key(course,member)
);
create table logit_private.study_groups(
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  course uuid references logit_private.shared_courses on delete cascade
);
create table logit_private.group_roles(
  group_id uuid references logit_private.study_groups on delete cascade,
  role text not null, can_invite boolean not null default false,can_edit boolean not null default false,
  can_manage boolean not null default false, primary key(group_id,role)
);
create table logit_private.group_memberships(
  group_id uuid not null, member uuid references auth.users on delete cascade, role text not null,
  foreign key(group_id,role) references logit_private.group_roles on delete cascade, primary key(group_id,member)
);
revoke all on all tables in schema logit_private from public,anon,authenticated;
do $$
declare tab text;
begin
  for tab in select tablename from pg_tables where schemaname='logit_private'
    loop execute format('alter table logit_private.%I enable row level security',tab); end loop;
end $$;
