-- Forward hardening migration. Keep 001 immutable after distribution.
create or replace function public.logit_apply_mutation(
  p_operation_id uuid,
  p_entity text,
  p_record_id text,
  p_payload jsonb,
  p_base_version bigint default null,
  p_deleted_at timestamptz default null
) returns table(accepted boolean, record_version bigint, journal_revision bigint)
language plpgsql security definer set search_path = public
as $$
declare
  current_version bigint;
  new_version bigint;
  new_revision bigint;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_entity not in ('semesters','subjects','sessions','assessments','gradeEntries','preferences') then
    raise exception 'unsupported synchronized entity' using errcode = '22023';
  end if;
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

revoke all on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) from public;
grant execute on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) to authenticated;
