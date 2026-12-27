-- Logit cloud-sync foundation. Apply only to the intended Supabase project.
create extension if not exists pgcrypto;

create table if not exists public.logit_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_key text not null,
  name text not null default 'Unnamed device',
  platform text not null default 'unknown',
  protocol_version integer not null default 1,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique(user_id, device_key)
);

create table if not exists public.logit_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entity text not null check (entity in ('semesters','subjects','sessions','assessments','gradeEntries','preferences')),
  record_id text not null,
  payload jsonb not null default '{}'::jsonb,
  version bigint not null default 1,
  deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(user_id, entity, record_id)
);

create table if not exists public.logit_change_journal (
  revision bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  entity text not null,
  record_id text not null,
  version bigint not null,
  changed_at timestamptz not null default now(),
  unique(user_id, operation_id)
);

create index if not exists logit_change_journal_user_revision_idx on public.logit_change_journal(user_id, revision);
create index if not exists logit_records_user_entity_idx on public.logit_records(user_id, entity);

alter table public.logit_devices enable row level security;
alter table public.logit_records enable row level security;
alter table public.logit_change_journal enable row level security;

create policy "devices owned by current user" on public.logit_devices for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "records owned by current user" on public.logit_records for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "journal readable by current user" on public.logit_change_journal for select using (auth.uid() = user_id);

create or replace function public.logit_apply_mutation(
  p_operation_id uuid,
  p_entity text,
  p_record_id text,
  p_payload jsonb,
  p_base_version bigint default null,
  p_deleted_at timestamptz default null
) returns table(accepted boolean, record_version bigint, journal_revision bigint)
language plpgsql security invoker set search_path = public
as $$
declare
  current_version bigint;
  new_version bigint;
  new_revision bigint;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select version into current_version from public.logit_records where user_id = auth.uid() and entity = p_entity and record_id = p_record_id for update;
  if current_version is not null and p_base_version is not null and current_version <> p_base_version then
    return query select false, current_version, null::bigint; return;
  end if;
  new_version := coalesce(current_version, 0) + 1;
  insert into public.logit_records(user_id, entity, record_id, payload, version, deleted_at, updated_at)
    values(auth.uid(), p_entity, p_record_id, coalesce(p_payload, '{}'::jsonb), new_version, p_deleted_at, now())
  on conflict(user_id, entity, record_id) do update set payload = excluded.payload, version = excluded.version, deleted_at = excluded.deleted_at, updated_at = now();
  insert into public.logit_change_journal(user_id, operation_id, entity, record_id, version)
    values(auth.uid(), p_operation_id, p_entity, p_record_id, new_version)
    returning revision into new_revision;
  return query select true, new_version, new_revision;
exception when unique_violation then
  select version into current_version from public.logit_records where user_id = auth.uid() and entity = p_entity and record_id = p_record_id;
  return query select true, current_version, null::bigint;
end;
$$;

grant execute on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) to authenticated;

