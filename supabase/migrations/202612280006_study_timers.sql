-- Elevated assurance is required for sync access once a TOTP factor is verified.
create or replace function public.logit_device_active()
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.logit_devices
    where user_id=auth.uid() and device_key='session:'||(auth.jwt()->>'session_id') and revoked_at is null)
    and (coalesce(auth.jwt()->>'aal','')='aal2' or not exists(
       select from auth.mfa_factors where user_id=auth.uid() and status='verified'))
$$;

create table public.logit_study_timer (
  user_id uuid primary key references auth.users on delete cascade,
  timer_id uuid not null,
  revision bigint not null,
  state text not null check (state in ('running','paused','finalized')),
  started_at timestamptz not null,
  changed_at timestamptz not null,
  elapsed_ms bigint not null default 0,
  origin text not null,
  payload jsonb not null
);
create table public.logit_timer_commands (
  user_id uuid references auth.users on delete cascade,
  command_id uuid not null,
  timer_id uuid not null,
  action text not null,
  primary key(user_id,command_id)
);
alter table public.logit_study_timer enable row level security;
alter table public.logit_timer_commands enable row level security;
revoke all on public.logit_study_timer,public.logit_timer_commands from public,anon,authenticated;

create function public.logit_timer(p_action text default 'read',p_command uuid default null,p_timer uuid default null,
  p_revision bigint default 0,p_payload jsonb default '{}',p_offline_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  t public.logit_study_timer%rowtype;
  cmd public.logit_timer_commands%rowtype;
  stamp timestamptz;
  accepted boolean := true;
  record_result record;
  course jsonb;
  device text;
begin
  if not public.logit_device_active() then raise exception 'Device authorization required' using errcode='42501'; end if;
  if p_action <> 'read' then perform pg_advisory_xact_lock(hashtextextended(actor::text,0)); end if;
  select * into t from public.logit_study_timer where user_id=actor;
  stamp := least(clock_timestamp(),coalesce(p_offline_at,clock_timestamp()));
  if p_action <> 'read' then
    if p_command is null or p_timer is null or p_action not in ('start','pause','resume','stop') then raise exception 'Invalid command'; end if;
    select * into cmd from public.logit_timer_commands where user_id=actor and command_id=p_command;
    if found then
      if cmd.timer_id<>p_timer or cmd.action<>p_action then raise exception 'Command mismatch'; end if;
    elsif p_action='stop' and t.timer_id=p_timer and t.state='finalized' then
      accepted := true;
    elsif p_revision is distinct from coalesce(t.revision,0) or
      (p_action='start' and coalesce(t.state,'finalized')<>'finalized') or
      (p_action<>'start' and (t.timer_id is distinct from p_timer or t.state='finalized')) or
      (p_action='pause' and t.state<>'running') or (p_action='resume' and t.state<>'paused') then
      accepted := false;
    else
      if p_action='start' then
        if exists(select from public.logit_timer_commands where user_id=actor and timer_id=p_timer) then raise exception 'Timer already used'; end if;
        select r.payload into course from public.logit_records r join public.logit_records semester
          on semester.user_id=r.user_id and semester.entity='semesters' and semester.record_id=r.payload->>'semesterStableId' and semester.deleted_at is null
          where r.user_id=actor and r.entity='subjects' and r.record_id=p_payload->>'subjectStableId' and r.deleted_at is null;
        if course is null then raise exception 'Sync or restore the class first'; end if;
        select name||' ('||platform||') '||left(id::text,6) into device from public.logit_devices
          where user_id=actor and device_key='session:'||(auth.jwt()->>'session_id');
        insert into public.logit_study_timer values(actor,p_timer,p_revision+1,'running',stamp,stamp,0,device,
          jsonb_build_object('subject',course->>'name','subjectStableId',p_payload->>'subjectStableId',
          'semesterStableId',course->>'semesterStableId','tag',left(coalesce(p_payload->>'tag',''),256)))
          on conflict(user_id) do update set timer_id=excluded.timer_id,revision=excluded.revision,state='running',
          started_at=stamp,changed_at=stamp,elapsed_ms=0,origin=excluded.origin,payload=excluded.payload returning * into t;
      else
        stamp := greatest(stamp,t.changed_at);
        update public.logit_study_timer set
          elapsed_ms=elapsed_ms+case when state='running' then floor(extract(epoch from stamp-changed_at)*1000)::bigint else 0 end,
          changed_at=stamp, revision=revision+1,
          state=case p_action when 'pause' then 'paused' when 'resume' then 'running' else 'finalized' end
          where user_id=actor returning * into t;
        if p_action='stop' then
          select * into record_result from public.logit_apply_authorized(gen_random_uuid(),'sessions','timer:'||p_timer,
            t.payload||jsonb_build_object('startTime',t.started_at,'endTime',stamp,'durationSeconds',t.elapsed_ms/1000,
            'timerId',p_timer,'origin',t.origin),0,null);
          if not record_result.accepted then raise exception 'Timer session identity collision'; end if;
        end if;
      end if;
      insert into public.logit_timer_commands values(actor,p_command,p_timer,p_action);
    end if;
  end if;
  return jsonb_build_object('accepted',accepted,'serverTime',clock_timestamp(),'timer',to_jsonb(t)-'user_id');
end; $$;
revoke all on function public.logit_timer(text,uuid,uuid,bigint,jsonb,timestamptz) from public,anon;
grant execute on function public.logit_timer(text,uuid,uuid,bigint,jsonb,timestamptz) to authenticated;
