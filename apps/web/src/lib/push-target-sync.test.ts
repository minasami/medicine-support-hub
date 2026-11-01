import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PUSH_PENDING_TOKEN_KEY,
  PUSH_TARGET_ID_KEY,
  PUSH_TARGET_USER_KEY,
  backoffDelays,
  flushPendingPushToken,
  registerPushOnce,
  removePushTarget,
  upsertPushTarget,
  withBackoff,
  type KeyValueStore,
  type PushPluginLike,
  type PushTargetApi,
} from "./push-target-sync.ts";

function memStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const httpErr = (code: number) => Object.assign(new Error(`http ${code}`), { code });

/**
 * Appwrite-like fake: one target per (user, session); create ignores the
 * client id when the session already has a target and returns the server $id;
 * other users' targets are 401/403; ids are server-generated.
 */
function fakeAppwrite() {
  const targets = new Map<string, { owner: string; token: string }>();
  const sessionTarget = new Map<string, string>();
  let serverSeq = 0;
  let clientSeq = 0;
  const calls: string[] = [];
  const state = { user: "userA" as string | null, session: "s1", forbidCode: 401 };
  const api: PushTargetApi = {
    async currentUserId() {
      return state.user;
    },
    async create(_clientId, token) {
      calls.push("create");
      if (!state.user) throw httpErr(401);
      const key = `${state.user}:${state.session}`;
      const existing = sessionTarget.get(key);
      if (existing && targets.has(existing)) {
        targets.get(existing)!.token = token;
        return existing; // Appwrite returns the session's existing target
      }
      const id = `srv_${++serverSeq}`;
      targets.set(id, { owner: state.user, token });
      sessionTarget.set(key, id);
      return id;
    },
    async update(id, token) {
      calls.push(`update:${id}`);
      const t = targets.get(id);
      if (!t) throw httpErr(404);
      if (t.owner !== state.user) throw httpErr(state.forbidCode);
      t.token = token;
    },
    async remove(id) {
      calls.push(`remove:${id}`);
      const t = targets.get(id);
      if (!t) throw httpErr(404);
      if (t.owner !== state.user) throw httpErr(403);
      targets.delete(id);
    },
    newId: () => `client_${++clientSeq}`,
  };
  return { api, targets, calls, state };
}

test("persists the server-returned target $id, not the client id", async () => {
  const store = memStore();
  const { api, targets } = fakeAppwrite();
  const r = await upsertPushTarget("tok1", api, store);
  assert.deepEqual(r, { ok: true, targetId: "srv_1", action: "created" });
  assert.equal(store.map.get(PUSH_TARGET_ID_KEY), "srv_1");
  assert.equal(store.map.get(PUSH_TARGET_USER_KEY), "userA");
  assert.equal(targets.get("srv_1")?.token, "tok1");
});

test("next launch updates the same server target (no zombie creates)", async () => {
  const store = memStore();
  const { api, targets, calls } = fakeAppwrite();
  await upsertPushTarget("tok1", api, store);
  const r = await upsertPushTarget("tok2", api, store);
  assert.deepEqual(r, { ok: true, targetId: "srv_1", action: "updated" });
  assert.equal(targets.size, 1);
  assert.deepEqual(calls, ["create", "update:srv_1"]);
});

test("create returning the session's existing target stores that id", async () => {
  const store = memStore();
  const { api, targets } = fakeAppwrite();
  await upsertPushTarget("tok1", api, store);
  store.map.delete(PUSH_TARGET_ID_KEY); // local id lost
  const r = await upsertPushTarget("tok2", api, store);
  assert.equal(r.ok && r.targetId, "srv_1");
  assert.equal(targets.size, 1);
  assert.equal(targets.get("srv_1")?.token, "tok2");
});

test("404 on update clears stored id and recreates", async () => {
  const store = memStore();
  const { api, targets } = fakeAppwrite();
  await upsertPushTarget("tok1", api, store);
  targets.clear(); // deleted server-side
  const r = await upsertPushTarget("tok2", api, store);
  assert.equal(r.ok && r.targetId, "srv_2");
  assert.equal(store.map.get(PUSH_TARGET_ID_KEY), "srv_2");
});

for (const code of [401, 403]) {
  test(`${code} on update (same stored owner) clears id and recreates`, async () => {
    const store = memStore();
    const { api, targets, state } = fakeAppwrite();
    await upsertPushTarget("tok1", api, store);
    // Server-side the target now belongs to someone else (e.g. session reset).
    targets.get("srv_1")!.owner = "other";
    state.forbidCode = code;
    state.session = "s2";
    const r = await upsertPushTarget("tok2", api, store);
    assert.equal(r.ok, true);
    assert.equal(r.ok && r.targetId, "srv_2");
    assert.equal(store.map.get(PUSH_TARGET_ID_KEY), "srv_2");
  });
}

test("account switch purges the previous user's target id without touching it", async () => {
  const store = memStore();
  const { api, targets, calls, state } = fakeAppwrite();
  await upsertPushTarget("tok", api, store);
  state.user = "userB";
  state.session = "s2";
  calls.length = 0;
  const r = await upsertPushTarget("tok", api, store);
  assert.equal(r.ok && r.targetId, "srv_2");
  assert.deepEqual(calls, ["create"], "never updates userA's target");
  assert.equal(store.map.get(PUSH_TARGET_USER_KEY), "userB");
  assert.equal(targets.get("srv_1")?.owner, "userA");
});

test("409 on create with no stored id is a pending (transient) error, no bogus update", async () => {
  const store = memStore();
  const { api, calls } = fakeAppwrite();
  api.create = async () => {
    calls.push("create");
    throw httpErr(409);
  };
  const r = await upsertPushTarget("tok", api, store);
  assert.equal(r.ok, false);
  assert.deepEqual(calls, ["create"]);
  assert.equal(store.map.get(PUSH_PENDING_TOKEN_KEY), "tok");
});

test("409 on create after a stored-id 404 never retries the dead id (pending)", async () => {
  const store = memStore();
  store.setItem(PUSH_TARGET_ID_KEY, "srv_9");
  store.setItem(PUSH_TARGET_USER_KEY, "userA");
  const updates: string[] = [];
  let first = true;
  const api: PushTargetApi = {
    currentUserId: async () => "userA",
    create: async () => {
      throw httpErr(409);
    },
    update: async (id) => {
      updates.push(id);
      if (first) {
        first = false;
        throw httpErr(404);
      }
    },
    remove: async () => {},
    newId: () => "client_x",
  };
  const r = await upsertPushTarget("tok", api, store);
  assert.deepEqual(updates, ["srv_9"]);
  assert.equal(r.ok, false);
  assert.equal(store.getItem(PUSH_PENDING_TOKEN_KEY), "tok");
});

test("signed out: token kept pending, flushed after sign-in", async () => {
  const store = memStore();
  const { api, targets, state } = fakeAppwrite();
  state.user = null;
  const r = await upsertPushTarget("tok", api, store);
  assert.deepEqual(r, { ok: false, pending: true, error: "not_authenticated" });
  assert.equal(targets.size, 0);
  state.user = "userA";
  const f = await flushPendingPushToken(api, store);
  assert.equal(f?.ok, true);
  assert.equal(store.map.has(PUSH_PENDING_TOKEN_KEY), false);
  assert.equal(await flushPendingPushToken(api, store), null);
});

test("transient server error keeps token pending", async () => {
  const store = memStore();
  const { api } = fakeAppwrite();
  api.create = async () => {
    throw httpErr(500);
  };
  const r = await upsertPushTarget("tok", api, store);
  assert.equal(r.ok, false);
  assert.equal(store.map.get(PUSH_PENDING_TOKEN_KEY), "tok");
});

test("sign-out race: cancellation during create removes the new target and stores nothing", async () => {
  const store = memStore();
  const { api, targets } = fakeAppwrite();
  let cancelled = false;
  const realCreate = api.create.bind(api);
  api.create = async (id, tok) => {
    const out = await realCreate(id, tok);
    cancelled = true; // user signed out while create was in flight
    return out;
  };
  const r = await upsertPushTarget("tok", api, store, { isCancelled: () => cancelled });
  assert.deepEqual(r, { ok: false, pending: true, error: "cancelled" });
  assert.equal(targets.size, 0, "ghost target removed");
  assert.equal(store.map.has(PUSH_TARGET_ID_KEY), false);
});

test("cancelled before any write performs no API writes", async () => {
  const store = memStore();
  const { api, calls } = fakeAppwrite();
  const r = await upsertPushTarget("tok", api, store, { isCancelled: () => true });
  assert.equal(r.ok, false);
  assert.deepEqual(calls, []);
});

test("sign-out removes the real server target and re-arms token", async () => {
  const store = memStore();
  const { api, targets } = fakeAppwrite();
  await upsertPushTarget("tok", api, store);
  const r = await removePushTarget(api, store);
  assert.deepEqual(r, { removed: true });
  assert.equal(targets.size, 0);
  assert.equal(store.map.has(PUSH_TARGET_ID_KEY), false);
  assert.equal(store.map.has(PUSH_TARGET_USER_KEY), false);
  assert.equal(store.map.get(PUSH_PENDING_TOKEN_KEY), "tok");
  assert.deepEqual(await removePushTarget(api, store), { removed: false });
});

function fakePlugin(behavior: "token" | "reject" | "error" | "silent") {
  const live = new Set<string>();
  let n = 0;
  const listeners: Record<string, (x: any) => void> = {};
  const plugin: PushPluginLike = {
    async addListener(event: string, cb: (x: any) => void) {
      const id = `${event}#${++n}`;
      live.add(id);
      listeners[event] = cb;
      return { remove: async () => void live.delete(id) };
    },
    async register() {
      if (behavior === "reject") throw new Error("native_register_failed");
      if (behavior === "token") queueMicrotask(() => listeners.registration?.({ value: "fcm-1" }));
      if (behavior === "error")
        queueMicrotask(() => listeners.registrationError?.({ error: "boom" }));
    },
  } as PushPluginLike;
  return { plugin, live };
}

test("registerPushOnce resolves the token and removes its listeners", async () => {
  const { plugin, live } = fakePlugin("token");
  assert.equal(await registerPushOnce(plugin, 1000), "fcm-1");
  assert.equal(live.size, 0);
});

test("listener cleanup on immediate register() rejection (no leak)", async () => {
  const { plugin, live } = fakePlugin("reject");
  await assert.rejects(registerPushOnce(plugin, 1000), /native_register_failed/);
  assert.equal(live.size, 0);
});

test("registrationError and timeout both clean up listeners", async () => {
  const a = fakePlugin("error");
  await assert.rejects(registerPushOnce(a.plugin, 1000), /boom/);
  assert.equal(a.live.size, 0);
  const b = fakePlugin("silent");
  await assert.rejects(registerPushOnce(b.plugin, 20), /registration_timeout/);
  assert.equal(b.live.size, 0);
});

test("backoff delays grow exponentially and are capped", () => {
  assert.deepEqual(backoffDelays(4, 2000), [2000, 4000, 8000]);
  assert.deepEqual(backoffDelays(6, 10000, 30000), [10000, 20000, 30000, 30000, 30000]);
});

test("withBackoff retries timeouts until success instead of dropping", async () => {
  const slept: number[] = [];
  let tries = 0;
  const v = await withBackoff(
    async () => {
      tries++;
      if (tries < 3) throw new Error("registration_timeout");
      return "token";
    },
    { attempts: 4, baseMs: 100, sleep: async (ms) => void slept.push(ms) },
  );
  assert.equal(v, "token");
  assert.deepEqual(slept, [100, 200]);
});

test("withBackoff stops immediately when shouldRetry is false (sign-out)", async () => {
  let tries = 0;
  await assert.rejects(
    withBackoff(
      async () => {
        tries++;
        throw new Error("cancelled");
      },
      { attempts: 4, sleep: async () => {}, shouldRetry: () => false },
    ),
    /cancelled/,
  );
  assert.equal(tries, 1);
});

// ---- Review round 2 fixes ----
import {
  PUSH_LAST_TOKEN_KEY,
  raceWithTimeout,
  resumePushWithEpoch,
  toPushRegisterResult,
} from "./push-target-sync.ts";

test("R2#1 resume: sign-out during flush aborts before re-registering", async () => {
  let epoch = 0;
  let registerCalls = 0;
  let sawCancelled = false;
  const res = await resumePushWithEpoch(
    () => epoch,
    async (isCancelled) => {
      epoch++; // signOut bumps the epoch mid-flush
      sawCancelled = isCancelled();
    },
    async () => {
      registerCalls++;
      return { registered: true, deferred: false };
    },
  );
  assert.equal(sawCancelled, true);
  assert.equal(registerCalls, 0);
  assert.deepEqual(res, { registered: false, deferred: true, error: "cancelled" });
});

test("R2#1 resume: no sign-out → registers (even if flush throws)", async () => {
  let registerCalls = 0;
  const res = await resumePushWithEpoch(
    () => 0,
    async () => {
      throw new Error("offline");
    },
    async () => {
      registerCalls++;
      return { registered: true, deferred: false, token: "t" };
    },
  );
  assert.equal(registerCalls, 1);
  assert.equal(res.registered, true);
});

test("R2#2 register result reflects the real sync result", () => {
  assert.deepEqual(toPushRegisterResult("t", { ok: true, targetId: "x", action: "created" }), {
    registered: true,
    deferred: false,
    token: "t",
  });
  const signedOut = toPushRegisterResult("t", { ok: false, pending: true, error: "not_authenticated" });
  assert.equal(signedOut.registered, false);
  assert.equal(signedOut.deferred, true);
  assert.equal(signedOut.pending, true);
  assert.equal(signedOut.error, "not_authenticated");
  const cancelled = toPushRegisterResult("t", { ok: false, pending: true, error: "cancelled" });
  assert.equal(cancelled.registered, false);
  const empty = toPushRegisterResult("t", { ok: false, pending: false, error: "empty_token" });
  assert.equal(empty.registered, false);
  assert.equal(empty.pending, false);
});

test("R2#3 sign-out during update keeps the pending token and reports cancelled", async () => {
  const store = memStore();
  store.setItem(PUSH_TARGET_ID_KEY, "t1");
  store.setItem(PUSH_TARGET_USER_KEY, "u1");
  let signedOut = false;
  const api: PushTargetApi = {
    currentUserId: async () => "u1",
    newId: () => "new",
    create: async () => "srv",
    update: async () => {
      // removePushTarget runs during the in-flight update
      await removePushTarget(api, store);
      signedOut = true;
    },
    remove: async () => {},
  };
  const res = await upsertPushTarget("tok", api, store, { isCancelled: () => signedOut });
  assert.equal(res.ok, false);
  assert.equal((res as { error?: string }).error, "cancelled");
  assert.equal(store.getItem(PUSH_PENDING_TOKEN_KEY), "tok");
  assert.equal(store.getItem(PUSH_LAST_TOKEN_KEY), "tok");
  assert.equal(store.getItem(PUSH_TARGET_ID_KEY), null);
});

for (const code of [401, 403, 404]) {
  test(`R2#4 ${code} on update then 409 on create does not retry the dead id`, async () => {
    const store = memStore();
    store.setItem(PUSH_TARGET_ID_KEY, "dead");
    store.setItem(PUSH_TARGET_USER_KEY, "u1");
    const updates: string[] = [];
    const api: PushTargetApi = {
      currentUserId: async () => "u1",
      newId: () => "new",
      create: async () => {
        throw httpErr(409);
      },
      update: async (id) => {
        updates.push(id);
        throw httpErr(code);
      },
      remove: async () => {},
    };
    const res = await upsertPushTarget("tok", api, store);
    assert.deepEqual(updates, ["dead"]); // exactly once, never retried
    assert.equal(res.ok, false);
    assert.equal((res as { pending?: boolean }).pending, true);
    assert.match(String((res as { error?: string }).error), /409/);
    assert.equal(store.getItem(PUSH_TARGET_ID_KEY), null);
    assert.equal(store.getItem(PUSH_PENDING_TOKEN_KEY), "tok");
  });
}

test("R2#5 raceWithTimeout clears its timer when the promise settles first", async () => {
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const live = new Set<unknown>();
  (globalThis as any).setTimeout = (fn: () => void, ms: number) => {
    const h = realSet(fn, ms);
    live.add(h);
    return h;
  };
  (globalThis as any).clearTimeout = (h: any) => {
    live.delete(h);
    realClear(h);
  };
  try {
    assert.equal(await raceWithTimeout(Promise.resolve("done"), 5000), "done");
    assert.equal(live.size, 0);
    await assert.rejects(raceWithTimeout(Promise.reject(new Error("x")), 5000));
    assert.equal(live.size, 0);
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
  }
});

test("R2#5 raceWithTimeout resolves undefined on timeout", async () => {
  const never = new Promise<string>(() => {});
  assert.equal(await raceWithTimeout(never, 10), undefined);
});
