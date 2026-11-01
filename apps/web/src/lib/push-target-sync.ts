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
/** Appwrite user id that owns PUSH_TARGET_ID_KEY. */
export const PUSH_TARGET_USER_KEY = "msh_appwrite_push_target_user";

export interface PushTargetApi {
  /** Current Appwrite user id, or null when signed out. */
  currentUserId(): Promise<string | null>;
  /**
   * Create a push target. Appwrite may return an existing target for the
   * session/provider with a different $id — return the server $id.
   */
  create(targetId: string, token: string): Promise<string | void>;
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
 * - Stored target belongs to a different user → purge it (never touch it).
 * - Reuses the stored targetId (update); 401/403/404 → clear + recreate.
 * - Persists the server-returned target $id from create.
 * - 409 on create → update only a previously stored id, else transient error.
 * - Not signed in / cancelled / transient failure → token kept pending.
 */
export async function upsertPushTarget(
  token: string,
  api: PushTargetApi,
  store: KeyValueStore,
  opts: { isCancelled?: () => boolean } = {},
): Promise<UpsertResult> {
  const value = token?.trim();
  if (!value) return { ok: false, pending: false, error: "empty_token" };
  const cancelled = () => Boolean(opts.isCancelled?.());

  safeSet(store, PUSH_LAST_TOKEN_KEY, value);

  let userId: string | null = null;
  try {
    userId = await api.currentUserId();
  } catch {
    userId = null;
  }
  if (!userId) {
    safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
    return { ok: false, pending: true, error: "not_authenticated" };
  }
  if (cancelled()) {
    safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
    return { ok: false, pending: true, error: "cancelled" };
  }

  let stored = safeGet(store, PUSH_TARGET_ID_KEY);
  const owner = safeGet(store, PUSH_TARGET_USER_KEY);
  if (stored && owner !== userId) {
    // Account switch (or legacy id without owner): the old target is not ours.
    safeRemove(store, PUSH_TARGET_ID_KEY);
    safeRemove(store, PUSH_TARGET_USER_KEY);
    stored = null;
  }

  try {
    if (stored) {
      try {
        await api.update(stored, value);
        if (cancelled()) {
          // Signed out mid-update: keep the token armed for the next sign-in.
          safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
          return { ok: false, pending: true, error: "cancelled" };
        }
        safeRemove(store, PUSH_PENDING_TOKEN_KEY);
        return { ok: true, targetId: stored, action: "updated" };
      } catch (e) {
        const code = errCode(e);
        if (code !== 401 && code !== 403 && code !== 404) throw e;
        // Deleted server-side, expired session, or not owned → recreate.
        safeRemove(store, PUSH_TARGET_ID_KEY);
        safeRemove(store, PUSH_TARGET_USER_KEY);
        // The id is dead: a later 409 on create must not retry it.
        stored = null;
      }
    }
    if (cancelled()) {
      safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
      return { ok: false, pending: true, error: "cancelled" };
    }

    let targetId = api.newId();
    let action: "created" | "updated" = "created";
    try {
      const serverId = await api.create(targetId, value);
      if (typeof serverId === "string" && serverId.trim()) targetId = serverId.trim();
    } catch (e) {
      if (errCode(e) !== 409 || !stored) throw e;
      // Only a previously stored id can be the conflicting existing target.
      await api.update(stored, value);
      targetId = stored;
      action = "updated";
    }
    if (cancelled()) {
      // Signed out mid-flight: don't leave a live target behind.
      try {
        await api.remove(targetId);
      } catch {
        /* best effort */
      }
      safeSet(store, PUSH_PENDING_TOKEN_KEY, value);
      return { ok: false, pending: true, error: "cancelled" };
    }
    safeSet(store, PUSH_TARGET_ID_KEY, targetId);
    safeSet(store, PUSH_TARGET_USER_KEY, userId);
    safeRemove(store, PUSH_PENDING_TOKEN_KEY);
    return { ok: true, targetId, action };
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
  opts: { isCancelled?: () => boolean } = {},
): Promise<UpsertResult | null> {
  const pending = safeGet(store, PUSH_PENDING_TOKEN_KEY);
  if (!pending) return null;
  return upsertPushTarget(pending, api, store, opts);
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
  safeRemove(store, PUSH_TARGET_USER_KEY);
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

/** Minimal slice of @capacitor/push-notifications used for one register round. */
export interface PushPluginLike {
  addListener(
    event: "registration",
    cb: (token: { value: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    event: "registrationError",
    cb: (err: { error?: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  register(): Promise<void>;
}

/**
 * One register() round. Listener handles are awaited BEFORE register() so an
 * immediate rejection can never orphan them; handles are always removed.
 * Removes only its own listeners (never removeAllListeners).
 */
export async function registerPushOnce(
  plugin: PushPluginLike,
  timeoutMs = 8000,
): Promise<string> {
  const handles: Array<{ remove: () => Promise<void> }> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    let resolveToken!: (v: string) => void;
    let rejectToken!: (e: Error) => void;
    const result = new Promise<string>((resolve, reject) => {
      resolveToken = resolve;
      rejectToken = reject;
    });
    handles.push(
      await plugin.addListener("registration", (token) => resolveToken(token.value)),
    );
    handles.push(
      await plugin.addListener("registrationError", (err) =>
        rejectToken(new Error(String(err?.error || "registration_error"))),
      ),
    );
    timer = setTimeout(() => rejectToken(new Error("registration_timeout")), timeoutMs);
    await plugin.register();
    return await result;
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    await Promise.all(handles.map((h) => h.remove().catch(() => undefined)));
  }
}

/** Result of a native registration attempt, as reported to the UI. */
export type PushRegisterResult = {
  registered: boolean;
  deferred: boolean;
  token?: string;
  error?: string;
  /** true when the token was obtained but upsert waits for sign-in / retry */
  pending?: boolean;
};

/** Map a token + Appwrite sync result to the UI result: registered only on success. */
export function toPushRegisterResult(
  token: string,
  sync: { ok: boolean; pending?: boolean; error?: string },
): PushRegisterResult {
  if (sync.ok) return { registered: true, deferred: false, token };
  return { registered: false, deferred: true, token, pending: Boolean(sync.pending), error: sync.error };
}

/**
 * Resume flow: flush a pending token, then re-register — unless a sign-out
 * bumped the epoch meanwhile (never start a fresh, uncancelled registration).
 */
export async function resumePushWithEpoch(
  getEpoch: () => number,
  flush: (isCancelled: () => boolean) => Promise<unknown>,
  register: () => Promise<PushRegisterResult>,
): Promise<PushRegisterResult> {
  const epoch = getEpoch();
  const isCancelled = () => epoch !== getEpoch();
  try {
    await flush(isCancelled);
  } catch {
    /* retried by register below */
  }
  if (isCancelled()) return { registered: false, deferred: true, error: "cancelled" };
  return register();
}

/** Await `p` for at most `ms`; the timer is always cleared. */
export async function raceWithTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<undefined>((r) => {
        timer = setTimeout(() => r(undefined), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
