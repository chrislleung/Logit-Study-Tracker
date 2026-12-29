create or replace function public.logit_media(action text,args jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  v_device uuid;
  waiting_item logit_private.waiting;
  result jsonb;
  item uuid;
  src uuid;
  media_key uuid;
  sha text;
begin
  select id into v_device from public.logit_devices where user_id=uid and revoked_at is null
    and device_key='session:'||(auth.jwt()->>'session_id');
  if v_device is null then raise exception 'Active device required' using errcode='42501'; end if;
  if octet_length(args::text)>65536 then raise exception 'Media message too large'; end if;
  if action not in ('request','cancel','list') then return public.logit_connected_media(action,args); end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,7));
  if action='cancel' then
    delete from logit_private.waiting where owner=uid and recipient=v_device and id=(args->>'id')::uuid;
    if found then return 'true'; end if;
  elsif action='request' then
    src:=(args->>'source')::uuid;
    media_key:=(args->>'media_id')::uuid;
    sha:=args->>'digest';
    if not exists(select from logit_private.media m join public.logit_devices d on d.id=m.source
      where m.owner=uid and m.source=src and m.media_id=media_key and m.digest=sha and d.revoked_at is null and src<>v_device)
    then raise exception 'Unavailable source' using errcode='42501'; end if;
    select id into item from logit_private.transfers t where t.owner=uid and t.recipient=v_device and t.source=src
      and t.media_id=media_key and t.digest=sha and t.expires_at>now() and t.status='requested';
    if found then return to_jsonb(item); end if;
    select id into item from logit_private.waiting w where w.owner=uid and w.recipient=v_device and w.source=src
      and w.media_id=media_key and w.digest=sha;
    if found then return to_jsonb(item); end if;
    if not exists(select from logit_private.media_presence where media_presence.device=src and seen>now()-interval '25 seconds') then
      if (select count(*) from logit_private.waiting where owner=uid)>=32 then raise exception 'Queue full'; end if;
      insert into logit_private.waiting(owner,source,recipient,media_id,digest)
        values(uid,src,v_device,media_key,sha) returning id into item;
      return to_jsonb(item);
    end if;
  else
    insert into logit_private.media_presence(device) values(v_device)
      on conflict on constraint media_presence_pkey do update set seen=now()
      where logit_private.media_presence.seen<now()-interval '8 seconds';
    delete from logit_private.waiting w where w.owner=uid and exists(
      select from public.logit_devices d where d.id in (w.source,w.recipient) and d.revoked_at is not null);
    for waiting_item in select w.* from logit_private.waiting w join logit_private.media_presence p
      on w.source=p.device where w.owner=uid and w.recipient=v_device and p.seen>now()-interval '25 seconds'
      order by w.created_at limit 1
    loop
      begin
        perform public.logit_connected_media('request',to_jsonb(waiting_item));
        delete from logit_private.waiting where id=waiting_item.id;
      exception when raise_exception then
        if sqlerrm<>'Transfer limit reached' then raise; end if;
      end;
    end loop;
    result:=public.logit_connected_media('list',args);
    return jsonb_set(result,'{tickets}',(result->'tickets')||coalesce((
      select jsonb_agg((to_jsonb(w)-'owner')||jsonb_build_object('waiting',true,'filename',m.filename,'bytes',m.bytes))
      from logit_private.waiting w join logit_private.media m using(source,media_id,digest)
      where w.owner=uid and w.recipient=v_device),'[]'));
  end if;
  return public.logit_connected_media(action,args);
end $$;
revoke all on function public.logit_media(text,jsonb) from public,anon;
grant execute on function public.logit_media(text,jsonb) to authenticated;
