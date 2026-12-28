import React, { useEffect, useRef, useState } from 'react';
import {createSupabaseClient,loadSession} from './supabaseClient';
import {protectedWrite} from './workspaceSecurity';
import {createStableId} from './ids';
import {addRecord} from './persistence';
import {resolveStableRelationships} from './syncRelations';

const key = 'active-study-timer';
const active = t => t?.state === 'running' || t?.state === 'paused';
export function elapsedMs(timer,now) {
  if (!timer) return 0;
  return Number(timer.elapsed_ms || 0) + (timer.state==='running' ? Math.max(0,now-Date.parse(timer.changed_at)) : 0);
}
function advance(timer,command,stamp) {
  if (command.p_action==='start') return {
    timer_id:command.p_timer,revision:command.p_revision+1,state:'running',started_at:stamp,changed_at:stamp,
    elapsed_ms:0,payload:command.p_payload,origin:'This device'
  };
  return {...timer,elapsed_ms:elapsedMs(timer,Date.parse(stamp)),changed_at:stamp,revision:timer.revision+1,
    state:{pause:'paused',resume:'running',stop:'finalized'}[command.p_action]};
}

export default function SharedTimer({db,subject,tag,format,color,onActive}) {
  const [view,setView] = useState(null);
  const [notice,setNotice] = useState('');
  const [now,setNow] = useState(Date.now);
  const send = useRef(null);
  useEffect(() => {
    let disposed=false, online=false, busy=false, writing=false;
    let sample = {wall:Date.now(),mono:performance.now()};
    const clock = () => sample.wall + performance.now()-sample.mono;
    const initial = {workspaceId:key,queue:[],timer:null};
    let saved;
    const render = () => {
      if (disposed) return;
      setNow(clock());setView(saved);
      onActive(active(saved.timer));
    };
    const save = async next => {
      await protectedWrite(db,[db.workspaceMeta],()=>db.workspaceMeta.put(next));
      saved=next;
      render();
    };
    async function sync() {
      if (disposed || busy || writing || !saved) return;
      busy=true;
      try {
        const session = await loadSession();
        if (!session || !db.registeredDevice) {online=false;return;}
        const client=createSupabaseClient();
        const before = saved;
        const command = saved.queue[0];
        if (saved.localOnly) {
          if (active(saved.timer)) return;
          const t = saved.timer;
          const stableId='timer:'+t.timer_id;
          if (!await db.sessions.where('stableId').equals(stableId).first()) {
            const row = await resolveStableRelationships(db,'sessions',t.payload);
            await addRecord(db,'sessions',{...row,stableId,timerId:t.timer_id,origin:t.origin,startTime:t.started_at,
              endTime:t.changed_at,durationSeconds:Math.floor(t.elapsed_ms/1000)});
          }
          await save({...initial});
          return;
        }
        const {localAt,...wire}=command || {};
        if (command && !online && localAt) wire.p_offline_at=localAt;
        const response = await client.timer(session,wire);
        if (disposed || writing || before!==saved) return;
        online=true;
        if (!command && !saved.localOnly) setNotice('');
        sample={wall:Date.parse(response.serverTime),mono:performance.now()};
        const timer=response.timer?.timer_id ? response.timer : null;
        if (command) {
          if (!response.accepted && command.p_action==='start') {
            await save({...saved,localOnly:true,queue:[]});
            setNotice('A different timer was active. This timer will be saved separately.');
          } else if (!response.accepted) {
            await save({...initial,timer,refused:saved.queue});
            setNotice('Another device changed this timer. Review its latest state.');
          } else {
            const queue=saved.queue.slice(1);
            await save({...saved,queue,timer:queue.length?saved.timer:timer});
            if (!queue.length) setNotice('');
          }
        } else if (saved.timer?.revision !== timer?.revision || !saved.ready) {
          await save({...saved,timer,ready:true});
        }
      } catch (error) {
        online=false;
        if (!disposed) setNotice(error.status===403?'Timer access revoked':'Waiting for timer sync');
      } finally {busy=false;}
    }
    send.current=async action=>{
      if (!saved || writing || disposed) return;
      if (action==='start' && !subject) { setNotice('Select a class first.');return; }
      if ((action==='start')===active(saved.timer)) return;
      writing=true;
      try {
        const stamp = new Date(clock()).toISOString();
        const command = {localAt:stamp,p_action:action,p_command:createStableId(),p_timer:action==='start'?createStableId():saved.timer.timer_id,
          p_revision:saved.timer?.revision || 0, p_offline_at:online && !saved.queue.length ? null : stamp};
        if (action==='start') {
          const semester=await db.semesters.get(subject.semesterId);
          if (!semester || semester.deletedAt) throw new Error('Semester unavailable');
          command.p_payload={subject:subject.name,subjectStableId:subject.stableId,semesterStableId:semester.stableId,tag};
        }
        const timer=advance(saved.timer,command,stamp);
        await save({...saved,timer,queue:[...saved.queue,command]});
        setNotice('Waiting for timer sync');
      } catch {setNotice('Timer could not be saved. Please retry.');}
      finally {writing=false;}
      await sync();
    };
    db.workspaceMeta.get(key).then(row=>{saved=row || initial;render();sync();});
    const refresh=setInterval(sync,3000);
    const tick=setInterval(()=>setNow(clock()),500);
    const stop=()=>{disposed=true;clearInterval(refresh);clearInterval(tick);};
    window.addEventListener('logit-sign-out',stop);
    window.addEventListener('focus',sync);
    return ()=>{stop();window.removeEventListener('focus',sync);window.removeEventListener('logit-sign-out',stop);};
  },[db,subject,tag,onActive]);
  const t=view?.timer;
  return <div aria-label="Shared study timer">
    {active(t) && <div>{t.payload.subject} &middot; {t.origin}</div>}
    <h2>{format(active(t)?elapsedMs(t,now)/1000:0)}</h2>
    {active(t)?<>
      <button className="btn" onClick={()=>send.current(t.state==='paused'?'resume':'pause')}>{t.state==='paused'?'Resume':'Pause'}</button>
      <button className="btn stop" onClick={()=>send.current('stop')}>Stop</button>
    </>:<button disabled={!view || !!view.queue.length} className="btn start" style={{backgroundColor:color,color:'#000'}} onClick={()=>send.current('start')}>Start Studying</button>}
    {notice && <div role="status">{notice}</div>}
  </div>;
}
