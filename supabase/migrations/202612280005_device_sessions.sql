-- Device authority follows the signed Auth session, independent of the client label.
revoke insert,update,delete,truncate on public.logit_devices from authenticated,anon,public;
create or replace function public.logit_device_active()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.logit_devices
    where user_id=auth.uid() and device_key='session:'||(auth.jwt()->>'session_id') and revoked_at is null)
$$;
revoke all on function public.logit_device_active() from public,anon;
grant execute on function public.logit_device_active() to authenticated;

create or replace function public.logit_register_device(p_device_key text,p_name text,p_platform text,p_protocol_version integer default 1)
returns uuid language plpgsql security definer set search_path='' as $$
declare session_key text := 'session:'||(auth.jwt()->>'session_id'); device_id uuid;
begin
  if auth.uid() is null or session_key is null then raise exception 'Session required' using errcode='42501'; end if;
  insert into public.logit_devices(user_id,device_key,name,platform,protocol_version,last_seen_at)
    values(auth.uid(),session_key,left(coalesce(nullif(trim(p_name),''),'Logit'),64),left(coalesce(p_platform,'unknown'),32),1,now())
    on conflict(user_id,device_key) do update set last_seen_at=now()
      where logit_devices.revoked_at is null
    returning id into device_id;
  if device_id is null then raise exception 'Device session revoked' using errcode='42501'; end if;
  return device_id;
end; $$;

create or replace function public.logit_revoke_device(p_device_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.logit_device_active() then raise exception 'Device authorization required' using errcode='42501'; end if;
  update public.logit_devices set revoked_at=coalesce(revoked_at,now())
    where id=p_device_id and user_id=auth.uid() and device_key <> 'session:'||(auth.jwt()->>'session_id');
  return found;
end; $$;
revoke all on function public.logit_register_device(text,text,text,integer),public.logit_revoke_device(uuid) from public,anon;
grant execute on function public.logit_register_device(text,text,text,integer),public.logit_revoke_device(uuid) to authenticated;
create policy active_devices_only on public.logit_devices as restrictive for select to authenticated using ((select public.logit_device_active()));
create policy active_devices_only on public.logit_records as restrictive for select to authenticated using ((select public.logit_device_active()));
create policy active_devices_only on public.logit_change_journal as restrictive for select to authenticated using ((select public.logit_device_active()));

-- Keep the versioned routine inaccessible to clients and gate its public entry point.
alter function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) rename to logit_apply_authorized;
revoke all on function public.logit_apply_authorized(uuid,text,text,jsonb,bigint,timestamptz) from public,anon,authenticated;
create function public.logit_apply_mutation(p_operation_id uuid,p_entity text,p_record_id text,p_payload jsonb,p_base_version bigint default null,p_deleted_at timestamptz default null)
returns table(accepted boolean,record_version bigint,journal_revision bigint)
language plpgsql security definer set search_path='' as $$
begin
  if not public.logit_device_active() then raise exception 'Device authorization required' using errcode='42501'; end if;
  return query select * from public.logit_apply_authorized(p_operation_id,p_entity,p_record_id,p_payload,p_base_version,p_deleted_at);
end; $$;
revoke all on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) from public,anon;
grant execute on function public.logit_apply_mutation(uuid,text,text,jsonb,bigint,timestamptz) to authenticated;
