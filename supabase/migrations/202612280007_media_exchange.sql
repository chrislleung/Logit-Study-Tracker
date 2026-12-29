-- An authenticated session is a device, never a client-supplied device label.
create schema if not exists logit_private;
revoke all on schema logit_private from public, anon, authenticated;
create table logit_private.media (
  owner uuid not null references auth.users on delete cascade,
  source uuid not null references public.logit_devices on delete cascade,
  media_id uuid not null,
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  bytes integer not null check (bytes between 1 and 8388608),
  filename text not null check (length(filename) between 5 and 160 and filename !~ '[[:cntrl:]/\\:*?"<>|]' and lower(filename) like '%.pdf'),
  created_at timestamptz not null default now(),
  primary key (source,media_id,digest)
);
create table logit_private.transfers (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users on delete cascade,
  source uuid not null references public.logit_devices on delete cascade,
  recipient uuid not null references public.logit_devices on delete cascade,
  media_id uuid not null,
  digest text not null,
  bytes integer not null,
  filename text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '1 hour',
  offer text, answer text,
  status text not null default 'requested',
  check (source<>recipient)
);
create index on logit_private.transfers(owner,expires_at);
create index on logit_private.media(owner);
revoke all on logit_private.transfers,logit_private.media from public,anon,authenticated;

create function public.logit_media(action text, args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  device uuid;
  file logit_private.media;
  ticket logit_private.transfers;
  signal text:=args->>'sdp';
begin
  select id into device from public.logit_devices where user_id=uid
    and device_key='session:'||(auth.jwt()->>'session_id') and revoked_at is null;
  if device is null then raise exception 'Active device required' using errcode='42501'; end if;
  if octet_length(args::text)>65536 then raise exception 'Media message too large'; end if;
  if action='list' then
    return jsonb_build_object('device',device,
      'files',coalesce((select jsonb_agg(to_jsonb(m)-'owner') from logit_private.media m
        join public.logit_devices d on d.id=m.source where m.owner=uid and d.revoked_at is null),'[]'),
      'tickets',coalesce((select jsonb_agg(to_jsonb(t)-'owner') from logit_private.transfers t
        join public.logit_devices s on s.id=t.source join public.logit_devices r on r.id=t.recipient
        where t.owner=uid and device in (t.source,t.recipient) and t.status='requested'
          and s.revoked_at is null and r.revoked_at is null and t.expires_at>clock_timestamp()),'[]'));
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7));
  if action='publish' then
    if (select count(*) from logit_private.media where owner=uid)>=200 then raise exception 'Media limit'; end if;
    insert into logit_private.media(owner,source,media_id,digest,bytes,filename)
      values(uid,device,(args->>'media_id')::uuid,args->>'digest',(args->>'bytes')::integer,args->>'filename')
      on conflict do nothing;
    return 'true';
  elsif action='withdraw' then
    delete from logit_private.media where owner=uid and source=device and media_id=(args->>'media_id')::uuid;
    update logit_private.transfers set status='cancelled',offer=null,answer=null where owner=uid and source=device
      and media_id=(args->>'media_id')::uuid and status='requested';
    return 'true';
  elsif action='request' then
    select m.* into strict file from logit_private.media m join public.logit_devices d on m.source=d.id
      where m.owner=uid and m.source=(args->>'source')::uuid and m.source<>device and d.revoked_at is null
        and m.media_id=(args->>'media_id')::uuid and m.digest=args->>'digest';
    select * into ticket from logit_private.transfers where owner=uid and recipient=device and source=file.source
      and media_id=file.media_id and digest=file.digest and status='requested' and expires_at>now();
    if found then return to_jsonb(ticket.id); end if;
    if (select count(*) from logit_private.transfers where owner=uid and created_at>now()-interval '1 hour')>=40
      or (select count(*)>=4 or coalesce(sum(bytes),0)+file.bytes>16777216 from logit_private.transfers
        where owner=uid and expires_at>now() and status='requested') then raise exception 'Transfer limit reached'; end if;
    insert into logit_private.transfers(owner,source,recipient,media_id,digest,bytes,filename)
      values(uid,file.source,device,file.media_id,file.digest,file.bytes,file.filename) returning * into ticket;
    return to_jsonb(ticket.id);
  end if;
  select t.* into ticket from logit_private.transfers t
    join public.logit_devices s on s.id=t.source join public.logit_devices r on r.id=t.recipient
    where t.id=(args->>'id')::uuid and t.owner=uid and device in (t.source,t.recipient)
    and s.revoked_at is null and r.revoked_at is null and t.expires_at>clock_timestamp() for update of t;
  if not found then raise exception 'Transfer unavailable' using errcode='42501'; end if;
  if action='received' and ticket.status='received' and device=ticket.recipient then return 'true'; end if;
  if ticket.status<>'requested' then raise exception 'Transfer ended'; end if;
  if action='authorize' then return 'true';
  elsif action='cancel' or (action='received' and device=ticket.recipient and args->>'digest'=ticket.digest) then
    update logit_private.transfers set status=case when action='cancel' then 'cancelled' else 'received' end,
      offer=null,answer=null where id=ticket.id;
  elsif action='offer' and device=ticket.source and signal like 'v=0%' and ticket.offer is null then
    update logit_private.transfers set offer=signal where id=ticket.id;
  elsif action='answer' and device=ticket.recipient and signal like 'v=0%' and ticket.offer is not null and ticket.answer is null then
    update logit_private.transfers set answer=signal where id=ticket.id;
  else raise exception 'Invalid transfer action' using errcode='42501'; end if;
  return 'true';
end $$;
revoke all on function public.logit_media(text,jsonb) from public,anon;
grant execute on function public.logit_media(text,jsonb) to authenticated;
