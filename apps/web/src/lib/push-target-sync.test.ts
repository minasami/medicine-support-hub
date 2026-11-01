import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PUSH_PENDING_TOKEN_KEY,
  PUSH_TARGET_ID_KEY,
  backoffDelays,
  flushPendingPushToken,
  removePushTarget,
  upsertPushTarget,
  withBackoff,
  type KeyValueStore,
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

function fakeApi(opts: { signedIn?: boolean; targets?: Map<string, string> } = {}) {
  const targets = opts.targets ?? new Map<string, string>();
  let n = 0;
  const calls: string[] = [];
  const api: PushTargetApi & { signedIn: boolean } = {
    signedIn: opts.signedIn ?? true,
    async isSignedIn() {
      return this.signedIn;
    },
    async create(id, token) {
      calls.push(`create:${id}`);
      if (targets.has(id)) throw Object.assign(new Error("exists"), { code: 409 });
      targets.set(id, token);
    },
    async update(id, token) {
      calls.push(`update:${id}`);
      if (!targets.has(id)) throw Object.assign(new Error("not found"), { code: 404 });
      targets.set(id, token);
    },
    async remove(id) {
      calls.push(`remove:${id}`);
      if (!targets.delete(id)) throw Object.assign(new Error("not found"), { code: 404 });
    },
    newId: () => `t${++n}`,
  };
  return { api, targets, calls };
}

test("creates a target and stores its id when none exists", async () => {
  const store = memStore();
  const { api, targets } = fakeApi();
  const r = await upsertPushTarget("tok1", api, store);
  assert.deepEqual(r, { ok: true, targetId: "t1", action: "created" });
  assert.equal(store.map.get(PUSH_TARGET_ID_KEY), "t1");
  assert.equal(targets.get("t1"), "tok1");
});

test("reuses stored target id via update (token rotation)", async () => {
  const store = memStore();
  const { api, targets, calls } = fakeApi();
  await upsertPushTarget("tok1", api, store);
  const r = await upsertPushTarget("tok2", api, store);
  assert.equal(r.ok && r.action, "updated");
  assert.equal(targets.get("t1"), "tok2");
  assert.deepEqual(calls, ["create:t1", "update:t1"]);
});

test("recreates when stored target was deleted server-side (404)", async () => {
  const store = memStore();
  store.setItem(PUSH_TARGET_ID_KEY, "gone");
  const { api, targets } = fakeApi();
  const r = await upsertPushTarget("tok", api, store);
  assert.equal(r.ok && r.action, "created");
  assert.equal(store.map.get(PUSH_TARGET_ID_KEY), "t1");
  assert.equal(targets.get("t1"), "tok");
});

test("create collision (409) falls back to update", async () => {
  const store = memStore();
  const targets = new Map([["t1", "old"]]);
  const { api } = fakeApi({ targets });
  const r = await upsertPushTarget("new", api, store);
  assert.equal(r.ok, true);
  assert.equal(targets.get("t1"), "new");
});

test("signed out: token kept pending, flushed after sign-in", async () => {
  const store = memStore();
  const { api, targets } = fakeApi({ signedIn: false });
  const r = await upsertPushTarget("tok", api, store);
  assert.deepEqual(r, { ok: false, pending: true, error: "not_authenticated" });
  assert.equal(store.map.get(PUSH_PENDING_TOKEN_KEY), "tok");
  assert.equal(targets.size, 0);
  api.signedIn = true;
  const f = await flushPendingPushToken(api, store);
  assert.equal(f?.ok, true);
  assert.equal(store.map.has(PUSH_PENDING_TOKEN_KEY), false);
  assert.equal(targets.get("t1"), "tok");
  assert.equal(await flushPendingPushToken(api, store), null);
});

test("transient server error keeps token pending", async () => {
  const store = memStore();
  const { api } = fakeApi();
  api.create = async () => {
    throw Object.assign(new Error("network"), { code: 0 });
  };
  const r = await upsertPushTarget("tok", api, store);
  assert.equal(r.ok, false);
  assert.equal(store.map.get(PUSH_PENDING_TOKEN_KEY), "tok");
});

test("sign-out removes target and re-arms token for next sign-in", async () => {
  const store = memStore();
  const { api, targets } = fakeApi();
  await upsertPushTarget("tok", api, store);
  const r = await removePushTarget(api, store);
  assert.deepEqual(r, { removed: true });
  assert.equal(targets.size, 0);
  assert.equal(store.map.has(PUSH_TARGET_ID_KEY), false);
  assert.equal(store.map.get(PUSH_PENDING_TOKEN_KEY), "tok");
  assert.deepEqual(await removePushTarget(api, store), { removed: false });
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

test("withBackoff gives up after the last attempt", async () => {
  let tries = 0;
  await assert.rejects(
    withBackoff(
      async () => {
        tries++;
        throw new Error("registration_timeout");
      },
      { attempts: 3, sleep: async () => {} },
    ),
    /registration_timeout/,
  );
  assert.equal(tries, 3);
});
