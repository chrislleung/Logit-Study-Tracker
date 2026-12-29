-- Registration records a session for revocation. It grants no data access.
-- AAL1 sessions may register while proceeding to their second factor.
create or replace function public.logit_register_device(p_device_key text,p_name text,p_platform text,p_protocol_version integer default 1)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,7));
  if public.logit_deletion_status() is not null or not exists(
    select from auth.sessions s where s.user_id=auth.uid() and s.id=(auth.jwt()->>'session_id')::uuid
      and (s.not_after is null or s.not_after>now()))
  then raise exception 'Account access restricted' using errcode='42501'; end if;
  return public.logit_register_session(p_device_key,p_name,p_platform,p_protocol_version);
end $$;
