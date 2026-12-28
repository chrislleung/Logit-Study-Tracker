-- Forward hardening migration. Keep 001 immutable after distribution.
create or replace function public.logit_apply_mutation(
  p_operation_id uuid,
  p_entity text,
  p_record_id text,
  p_payload jsonb,
  p_base_version bigint default null,
  p_deleted_at timestamptz default null
) returns table(accepted boolean, record_version bigint, journal_revision bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  current_version bigint;
  deleted timestamptz;
  prior public.logit_change_journal%rowtype;
  new_version bigint;
  new_revision bigint;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_entity not in ('semesters','subjects','sessions','assessments','gradeEntries','preferences') then
    raise exception 'unsupported synchronized entity' using errcode = '22023';
  end if;
  -- Serialize revision allocation through commit for each user's cursor.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 0));
  select * into prior from public.logit_change_journal
    where user_id = auth.uid() and operation_id = p_operation_id;
  if found then
    if prior.entity <> p_entity or prior.record_id <> p_record_id then
      raise exception 'operation identity mismatch';
    end if;
    return query select true, prior.version, prior.revision;
    return;
  end if;
  select version, deleted_at into current_version, deleted from public.logit_records
    where user_id = auth.uid() and entity = p_entity and record_id = p_record_id for update;
  if coalesce(current_version,0) <> coalesce(p_base_version,0)
    or (deleted is not null and (deleted <= clock_timestamp() - interval '720 hours'
        or p_deleted_at is not null or (p_payload->>'_restore') is distinct from 'true')) then
    return query select false, current_version, null::bigint; return;
  end if;
  p_deleted_at := case when p_deleted_at is not null then clock_timestamp() end;
  p_payload := coalesce(p_payload, '{}'::jsonb) - '_restore' - '_sync' - 'deletedAt';
  new_version := coalesce(current_version, 0) + 1;
  insert into public.logit_records(user_id, entity, record_id, payload, version, deleted_at, updated_at)
    values(auth.uid(), p_entity, p_record_id, coalesce(p_payload, '{}'::jsonb), new_version, p_deleted_at, now())
  on conflict(user_id, entity, record_id) do update set payload = excluded.payload, version = excluded.version, deleted_at = excluded.deleted_at, updated_at = now();
  insert into public.logit_change_journal(user_id, operation_id, entity, record_id, version)
    values(auth.uid(), p_operation_id, p_entity, p_record_id, new_version)
    returning revision into new_revision;
  return query select true, new_version, new_revision;
end;
$$;

revoke all on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) from public;
grant execute on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) to authenticated;

revoke insert, update, delete, truncate on public.logit_records, public.logit_change_journal from anon, authenticated, public;

create or replace function public.logit_purge_expired_tombstones()
returns bigint language plpgsql security definer set search_path = '' as $$
declare item record; removed bigint := 0;
begin
  for item in select user_id, entity, record_id from public.logit_records
      where deleted_at <= now() - interval '720 hours' and payload <> '{}'::jsonb
      order by user_id, entity, record_id limit 500 loop
    perform pg_advisory_xact_lock(hashtextextended(item.user_id::text, 0));
    update public.logit_records r set payload = '{}'::jsonb, version = version + 1, updated_at = now()
      where r.user_id = item.user_id and r.entity = item.entity and r.record_id = item.record_id
        and deleted_at <= now() - interval '720 hours' and payload <> '{}'::jsonb;
    if found then
      insert into public.logit_change_journal(user_id, operation_id, entity, record_id, version)
        select user_id, gen_random_uuid(), entity, record_id, version from public.logit_records r
        where r.user_id = item.user_id and r.entity = item.entity and r.record_id = item.record_id;
      removed := removed + 1;
    end if;
  end loop;
  return removed;
end; $$;
revoke all on function public.logit_purge_expired_tombstones() from public, anon, authenticated;
create extension if not exists pg_cron;
select cron.schedule('logit-expire-records','*/10 * * * *','select public.logit_purge_expired_tombstones()');
