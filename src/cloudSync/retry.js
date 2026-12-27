export function retryDelay(attempt, { baseMs = 1000, maxMs = 5 * 60 * 1000, random = Math.random } = {}) {
  const exponential = Math.min(maxMs, baseMs * (2 ** Math.max(0, attempt)));
  return Math.round(exponential * (0.75 + random() * 0.5));
}

export function nextRetry(attempt, now = Date.now(), options) {
  return { attempt: attempt + 1, nextAttemptAt: new Date(now + retryDelay(attempt, options)).toISOString() };
}

