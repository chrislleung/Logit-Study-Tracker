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
  const sorted = [...sessions].filter(session => session.startTime && session.endTime).sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  const overlaps = [];
  for (let i = 1; i < sorted.length; i++) if (new Date(sorted[i].startTime) < new Date(sorted[i - 1].endTime)) overlaps.push([sorted[i - 1], sorted[i]]);
  return overlaps;
}

