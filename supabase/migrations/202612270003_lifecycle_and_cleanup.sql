-- Account/device lifecycle and bounded tombstone cleanup foundations.
create table if not exists public.logit_account_lifecycle (
  user_id uuid primary key references auth.users(id) on delete cascade,
  deletion_requested_at timestamptz,
  recovery_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.logit_account_lifecycle enable row level security;
create policy "lifecycle owned by current user" on public.logit_account_lifecycle for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.logit_register_device(p_device_key text, p_name text, p_platform text, p_protocol_version integer default 1)
returns uuid language plpgsql security invoker set search_path = public as $$
declare device_id uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  insert into public.logit_devices(user_id, device_key, name, platform, protocol_version, last_seen_at, revoked_at)
    values(auth.uid(), p_device_key, coalesce(nullif(p_name,''),'Unnamed device'), coalesce(nullif(p_platform,''),'unknown'), p_protocol_version, now(), null)
  on conflict(user_id, device_key) do update set name=excluded.name, platform=excluded.platform, protocol_version=excluded.protocol_version, last_seen_at=now(), revoked_at=null
  returning id into device_id;
  return device_id;
end; $$;

create or replace function public.logit_revoke_device(p_device_id uuid)
returns boolean language plpgsql security invoker set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update public.logit_devices set revoked_at=now() where id=p_device_id and user_id=auth.uid();
  return found;
end; $$;

create or replace function public.logit_request_account_deletion()
returns timestamptz language plpgsql security invoker set search_path = public as $$
declare deadline timestamptz := now() + interval '30 days';
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  insert into public.logit_account_lifecycle(user_id, deletion_requested_at, recovery_until)
    values(auth.uid(), now(), deadline)
  on conflict(user_id) do update set deletion_requested_at=now(), recovery_until=deadline, updated_at=now();
  return deadline;
end; $$;

create or replace function public.logit_cancel_account_deletion()
returns boolean language plpgsql security invoker set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  update public.logit_account_lifecycle set deletion_requested_at=null, recovery_until=null, updated_at=now() where user_id=auth.uid();
  return found;
end; $$;

-- Scheduled infrastructure should call this with a service role after testing.
create or replace function public.logit_purge_expired_tombstones()
returns bigint language plpgsql security definer set search_path = public as $$
declare removed bigint;
begin
  delete from public.logit_records where deleted_at is not null and deleted_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  return removed;
end; $$;

revoke all on function public.logit_register_device(text,text,text,integer) from public;
revoke all on function public.logit_revoke_device(uuid) from public;
revoke all on function public.logit_request_account_deletion() from public;
revoke all on function public.logit_cancel_account_deletion() from public;
revoke all on function public.logit_purge_expired_tombstones() from public;
grant execute on function public.logit_register_device(text,text,text,integer) to authenticated;
grant execute on function public.logit_revoke_device(uuid) to authenticated;
grant execute on function public.logit_request_account_deletion() to authenticated;
grant execute on function public.logit_cancel_account_deletion() to authenticated;
