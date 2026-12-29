-- media_id identifies the document across devices. The digest identifies
-- immutable bytes. Never replicate local paths or local numeric class IDs.
alter table logit_private.media drop constraint media_filename_check;
alter table logit_private.media
  add column subject_key text check (length(subject_key) between 1 and 200),
  add column file_type text generated always as (lower(substring(filename from '[^.]+$'))) stored,
  add constraint media_filename_check check (
    case media_id
      when '00000000-0000-4000-8000-000000000001' then filename in ('portrait.png','portrait.jpeg','portrait.webp') and bytes<=2097152
      when '00000000-0000-4000-8000-000000000002' then filename='left.gif' and bytes<=2097152
      when '00000000-0000-4000-8000-000000000003' then filename='right.gif' and bytes<=2097152
      else length(filename) between 4 and 160 and filename !~ '[[:cntrl:]/\\:*?"<>|]'
        and filename !~* '^(con|prn|aux|nul|com[0-9]|lpt[0-9])\.'
        and filename ~* '^[^. ].*\.(pdf|png|jpg|jpeg|webp|gif|txt|md|csv|docx|xlsx|pptx|odt)$'
    end
  ) not valid;

alter table logit_private.transfers
  add column subject_key text,
  add column file_type text generated always as (lower(substring(filename from '[^.]+$'))) stored;

create function logit_private.link_attachment() returns trigger
language plpgsql set search_path='' as $$
begin
  select m.subject_key into new.subject_key from logit_private.media m
    where m.owner=new.owner and m.source=new.source and m.media_id=new.media_id and m.digest=new.digest;
  return new;
end $$;
revoke all on function logit_private.link_attachment() from public,anon,authenticated;
create trigger transfer_attachment before insert on logit_private.transfers
  for each row execute function logit_private.link_attachment();

create or replace function public.logit_media(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  key text:=args->>'subject_key';
  uid uuid:=auth.uid();
  origin uuid;
  response jsonb;
begin
  if not public.logit_device_active() then raise exception 'Device assurance required' using errcode='42501'; end if;
  if action not in ('publish','withdraw') then return public.logit_media_dispatch(action,args); end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7));
  select id into strict origin from public.logit_devices where user_id=uid and revoked_at is null
    and device_key='session:'||(auth.jwt()->>'session_id');
  if action='withdraw' and args->>'digest' is not null then
    delete from logit_private.media where source=origin and owner=uid and media_id=(args->>'media_id')::uuid and digest=args->>'digest';
    update logit_private.transfers set status='cancelled',offer=null,answer=null where owner=uid and source=origin
      and media_id=(args->>'media_id')::uuid and digest=args->>'digest' and status='requested';
    return 'true';
  end if;
  if action='publish' and key is not null and not exists(
    select from public.logit_records where user_id=uid and record_id=key and entity='subjects' and deleted_at is null)
  then raise exception 'Sync the class before sharing its attachment'; end if;
  response:=public.logit_media_dispatch(action,args);
  if action='publish' and key is not null then
    update logit_private.media set subject_key=key where owner=uid and source=origin
      and media_id=(args->>'media_id')::uuid and digest=args->>'digest' and (subject_key is null or subject_key=key);
    if not found then raise exception 'This version belongs to a different class'; end if;
  end if;
  return response;
end $$;
