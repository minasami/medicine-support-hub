// Exponential backoff with full jitter for Appwrite 429 / 5xx / network errors, honouring Retry-After.
export class HttpError extends Error {
  constructor(status, message, { retryAfterMs = null } = {}) {
    super(message); this.name = 'HttpError'; this.status = status; this.retryAfterMs = retryAfterMs;
  }
}

export class DeadlineError extends Error {
  constructor(message) { super(message); this.name = 'DeadlineError'; }
}

export const isRetryable = (e) => !(e instanceof HttpError) || e.status === 429 || e.status >= 500;

// Retry-After is either delta-seconds or an HTTP-date (RFC 9110 §10.2.3).
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : Math.max(0, t - now);
}

export function backoffDelay(attempt, { baseMs = 1000, capMs = 60_000, random = Math.random } = {}) {
  const ceiling = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(random() * ceiling); // full jitter
}

export async function withRetry(fn, {
  maxAttempts = 8, baseMs = 1000, capMs = 60_000, maxRetryAfterMs = 15 * 60_000, deadline = null, nowMs = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random, onRetry = () => {},
} = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      if (!isRetryable(e) || attempt + 1 >= maxAttempts) throw e;
      const jitter = backoffDelay(attempt, { baseMs, capMs, random });
      const ra = e instanceof HttpError && e.retryAfterMs != null ? Math.min(e.retryAfterMs, maxRetryAfterMs) : null;
      const delay = ra != null ? Math.max(ra, jitter) : jitter;
      // Never sleep past the caller's deadline (Lambda timeout): give up so the caller can save state first.
      if (deadline != null && nowMs() + delay >= deadline) throw new DeadlineError(`retry delay ${delay} ms would pass the deadline`);
      onRetry({ attempt: attempt + 1, delay, status: e.status ?? null, retryAfterMs: ra });
      await sleep(delay);
    }
  }
}
