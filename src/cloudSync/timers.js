export const TIMER_STATES = Object.freeze({ STOPPED: 'stopped', RUNNING: 'running', PAUSED: 'paused', FINALIZED: 'finalized' });

export function createTimer({ timerId, deviceId, subjectId, startedAt = new Date().toISOString() }) {
  return { timerId, deviceId, subjectId, state: TIMER_STATES.RUNNING, startedAt, pausedAt: null, finalizedAt: null, finalizedSessionId: null, revision: 1 };
}

export function transitionTimer(timer, action, at = new Date().toISOString()) {
  if (timer.state === TIMER_STATES.FINALIZED) return timer;
  if (action === 'pause' && timer.state === TIMER_STATES.RUNNING) return { ...timer, state: TIMER_STATES.PAUSED, pausedAt: at, revision: timer.revision + 1 };
  if (action === 'resume' && timer.state === TIMER_STATES.PAUSED) return { ...timer, state: TIMER_STATES.RUNNING, pausedAt: null, revision: timer.revision + 1 };
  if (action === 'stop' && timer.state !== TIMER_STATES.STOPPED) return { ...timer, state: TIMER_STATES.STOPPED, stoppedAt: at, revision: timer.revision + 1 };
  return timer;
}

export function finalizeTimer(timer, sessionId, at = new Date().toISOString()) {
  if (timer.finalizedSessionId) return timer;
  return { ...timer, state: TIMER_STATES.FINALIZED, finalizedAt: at, finalizedSessionId: sessionId, revision: timer.revision + 1 };
}

export function findOverlaps(sessions = []) {
  const sorted = sessions.filter(row=>!row.deletedAt && Date.parse(row.endTime)>Date.parse(row.startTime))
    .sort((a,b)=>Date.parse(a.startTime)-Date.parse(b.startTime) || String(a.stableId).localeCompare(String(b.stableId)));
  const overlaps=[];
  let active=[];
  for (const row of sorted) {
    active=active.filter(other=>Date.parse(other.endTime)>Date.parse(row.startTime));
    for (const other of active) overlaps.push([other,row]);
    active.push(row);
  }
  return overlaps;
}

// Preserve the source rows for editing. Count the union of overlapping timer
// intervals across the whole account before filtering down to one semester.
export function countedSessions(rows) {
  const active=rows.filter(row=>!row.deletedAt);
  const timers=active.filter(row=>row.timerId).sort((a,b)=>Date.parse(a.startTime)-Date.parse(b.startTime) || String(a.stableId).localeCompare(String(b.stableId)));
  let end=-Infinity;
  const adjusted=new Map();
  for (const row of timers) {
    const start=Date.parse(row.startTime), stop=Date.parse(row.endTime);
    if (!(stop>start)) continue;
    const remaining=Math.max(0,Math.floor((stop-Math.max(end,start))/1000));
    end=Math.max(end,stop);
    if (remaining<row.durationSeconds) adjusted.set(row.stableId,{...row,recordedSeconds:row.durationSeconds,durationSeconds:remaining});
  }
  return active.map(row=>adjusted.get(row.stableId) || row);
}
