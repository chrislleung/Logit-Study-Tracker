-- Match structured sync's server-side device and MFA policy for every media
-- entry point, including the second authorization check after a gateway read.
alter function public.logit_media(text,jsonb) rename to logit_media_dispatch;
alter function public.logit_storage_access(uuid,text) rename to logit_storage_dispatch;
revoke all on function public.logit_media_dispatch(text,jsonb),public.logit_storage_dispatch(uuid,text)
  from public,anon,authenticated;

create function public.logit_media(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.logit_device_active() then raise exception 'Device assurance required' using errcode='42501'; end if;
  return public.logit_media_dispatch(action,args);
end $$;
create function public.logit_storage_access(ticket uuid,operation text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.logit_device_active() then raise exception 'Device assurance required' using errcode='42501'; end if;
  return public.logit_storage_dispatch(ticket,operation);
end $$;
revoke all on function public.logit_media(text,jsonb),public.logit_storage_access(uuid,text) from public,anon;
grant execute on function public.logit_media(text,jsonb),public.logit_storage_access(uuid,text) to authenticated;
