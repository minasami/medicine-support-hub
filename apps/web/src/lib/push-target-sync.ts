/**
 * Pure push-target sync logic (no Appwrite / Capacitor imports) so it can be
 * unit-tested with injected dependencies. See appwrite-push.ts + native-notifications.ts.
 */

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const PUSH_TARGET_ID_KEY = "msh_appwrite_push_target_id";
export const PUSH_PENDING_TOKEN_KEY = "msh_push_pending_token";
export const PUSH_LAST_TOKEN_KEY = "msh_push_last_token";

export interface PushTargetApi {
  isSignedIn(): Promise<boolean>;
  create(targetId: string, token: string): Promise<void>;
  update(targetId: string, token: string): Promise<void>;
  remove(targetId: string): Promise<void>;
  newId(): string;
}

export type UpsertResult =
  | { ok: true; targetId: string; action: "created" | "updated" }
  | { ok: false; pending: boolean; error: string };

function errCode(e: unknown): number | undefined {
  const c = (e as { code?: unknown })?.code;
  return typeof c === "number" ? c : undefined;
}
function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function safeGet(store: KeyValueStore, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(store: KeyValueStore, key: string, value: string) {
  try {
    store.setItem(key, value);
  } catch {
    /* ignore */
  }
}
function safeRemove(store: KeyValueStore, key: string) {
  try {
    store.removeItem(key);
  } catch {
    /* ignore */
  }
}

/**
 * Create or update the Appwrite push target for `token`.
 * - Reuses the stored targetId (update); if the target is gone (404) → create.
 * - If create collides (409, target already exists) → update instead.
 * - Not signed in → token kept pending for retry after sign-in.
 */
export async function upsertPushTarget(
  token: string,
  api: PushTargetApi,
  store: KeyValueStore,
): Promise<UpsertResult> {
  const value = token?.trim();
  if (!value) return { ok: false, pending: false, error: "empty_token" };

  safeSet(store, PUSH_LAST_TOKEN_KEY, value);

  let signedIn = false;
  try {
    signedIn = await api.isSignedIn();
  } catch {
    signedIn = false;
  }
  if (!signedIn) {
    safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
    return { ok: false, pending: true, error: "not_authenticated" };
  }

  const stored = safeGet(store, PUSH_TARGET_ID_KEY);
  try {
    if (stored) {
      try {
        await api.update(stored, value);
        safeRemove(store, PUSH_PENDING_TOKEN_KEY);
        return { ok: true, targetId: stored, action: "updated" };
      } catch (e) {
        if (errCode(e) !== 404) throw e;
        // Target deleted server-side (or belonged to another session) → recreate.
      }
    }
    const targetId = api.newId();
    try {
      await api.create(targetId, value);
    } catch (e) {
      if (errCode(e) !== 409) throw e;
      await api.update(targetId, value);
    }
    safeSet(store, PUSH_TARGET_ID_KEY, targetId);
    safeRemove(store, PUSH_PENDING_TOKEN_KEY);
    return { ok: true, targetId, action: "created" };
  } catch (e) {
    // Transient failure: keep the token so the next launch / sign-in retries.
    safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
    return { ok: false, pending: true, error: errMsg(e) };
  }
}

/** Flush a token that arrived while signed out (call after sign-in / launch). */
export async function flushPendingPushToken(
  api: PushTargetApi,
  store: KeyValueStore,
): Promise<UpsertResult | null> {
  const pending = safeGet(store, PUSH_PENDING_TOKEN_KEY);
  if (!pending) return null;
  return upsertPushTarget(pending, api, store);
}

/**
 * Delete this device's push target (call BEFORE deleting the session).
 * Keeps the last token as pending so a later sign-in re-registers the device.
 */
export async function removePushTarget(
  api: PushTargetApi,
  store: KeyValueStore,
): Promise<{ removed: boolean; error?: string }> {
  const targetId = safeGet(store, PUSH_TARGET_ID_KEY);
  safeRemove(store, PUSH_TARGET_ID_KEY);
  const last = safeGet(store, PUSH_LAST_TOKEN_KEY);
  if (last) safeSet(store, PUSH_PENDING_TOKEN_KEY, last);
  if (!targetId) return { removed: false };
  try {
    await api.remove(targetId);
    return { removed: true };
  } catch (e) {
    if (errCode(e) === 404) return { removed: true };
    return { removed: false, error: errMsg(e) };
  }
}

/** Exponential backoff delays (ms) used between registration attempts. */
export function backoffDelays(attempts = 4, baseMs = 2000, maxMs = 30000): number[] {
  return Array.from({ length: Math.max(0, attempts - 1) }, (_, i) =>
    Math.min(maxMs, baseMs * 2 ** i),
  );
}

/**
 * Run `attempt` until it yields a token, waiting backoff delays between tries.
 * Each attempt resolves to a token or throws (timeout / registrationError).
 */
export async function withBackoff<T>(
  attempt: (n: number) => Promise<T>,
  opts: {
    attempts?: number;
    baseMs?: number;
    maxMs?: number;
    sleep?: (ms: number) => Promise<void>;
    shouldRetry?: (e: unknown) => boolean;
  } = {},
): Promise<T> {
  const delays = backoffDelays(opts.attempts ?? 4, opts.baseMs, opts.maxMs);
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastErr: unknown;
  for (let n = 0; n <= delays.length; n++) {
    try {
      return await attempt(n);
    } catch (e) {
      lastErr = e;
      if (opts.shouldRetry && !opts.shouldRetry(e)) break;
      if (n < delays.length) await sleep(delays[n]);
    }
  }
  throw lastErr;
}
