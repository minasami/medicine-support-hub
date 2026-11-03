import assert from "node:assert/strict";
import { test } from "node:test";
import { CAREERS_TOPIC_ID, type CareersAlertsApi, type KV, availableChannel, optIn, optOut, readOptIn, retryPending } from "./careers-alerts.ts";

function memKV(): KV {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
function fakeApi(o: Partial<CareersAlertsApi> = {}) {
  const calls: string[] = [];
  const api: CareersAlertsApi = {
    pushTargetId: () => null,
    subscribeTopic: async (t, id) => (calls.push(`sub:${t}:${id}`), { subscriberId: "s1" }),
    unsubscribeTopic: async (t, id) => void calls.push(`unsub:${t}:${id}`),
    saveOptIn: async (d) => (calls.push(`save:${d.channel}:${d.user_id}:${Object.keys(d).sort().join(",")}`), { documentId: "d1" }),
    deleteOptIn: async (id) => void calls.push(`del:${id}`),
    ...o,
  };
  return { api, calls };
}
const base = { locale: "en", platform: "web", now: () => new Date("2026-11-03T00:00:00Z") };

test("native push target subscribes to careers_updates and opt-out unsubscribes", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi({ pushTargetId: () => "t9" });
  const s = await optIn(api, kv, { ...base, userId: null });
  assert.equal(s.channel, "push_topic");
  assert.deepEqual(calls, [`sub:${CAREERS_TOPIC_ID}:t9`]);
  await optOut(api, kv);
  assert.equal(calls.at(-1), `unsub:${CAREERS_TOPIC_ID}:s1`);
  assert.equal(readOptIn(kv).enabled, false);
});

test("native topic failure is stored as pending push_topic, never asks for email", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi({ pushTargetId: () => "t9", subscribeTopic: async () => { throw new Error("404"); } });
  const s = await optIn(api, kv, { ...base, userId: null });
  assert.deepEqual({ channel: s.channel, pending: s.pending }, { channel: "push_topic", pending: true });
  assert.deepEqual(calls, []);
});

test("signed-in web user gets an account record with no email field", async () => {
  const { api, calls } = fakeApi();
  const s = await optIn(api, memKV(), { ...base, userId: "u1" });
  assert.equal(s.channel, "account");
  assert.deepEqual(calls, ["save:account:u1:channel,locale,platform,source,user_id"]);
});

test("guest on web has no channel and optIn refuses", async () => {
  const { api } = fakeApi();
  assert.equal(availableChannel(api, null), null);
  assert.equal(availableChannel(api, "u1"), "account");
  await assert.rejects(optIn(api, memKV(), { ...base, userId: null }), /sign_in_required/);
});

test("pending account request is retried and completes", async () => {
  const kv = memKV();
  let up = false;
  const { api } = fakeApi({ saveOptIn: async () => { if (!up) throw new Error("Collection not found"); return { documentId: "d2" }; } });
  assert.equal((await optIn(api, kv, { ...base, userId: "u1" })).pending, true);
  assert.equal((await retryPending(api, kv, { ...base, userId: null })).pending, true);
  up = true;
  const s = await retryPending(api, kv, { ...base, userId: "u1" });
  assert.equal(s.pending, undefined);
  assert.equal(s.documentId, "d2");
});

test("opt-out deletes the record and surfaces failures without clearing state", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi();
  await optIn(api, kv, { ...base, userId: "u1" });
  await optOut(api, kv);
  assert.equal(calls.at(-1), "del:d1");
  await optIn(api, kv, { ...base, userId: "u1" });
  const failing = { ...api, deleteOptIn: async () => { throw new Error("network"); } };
  await assert.rejects(optOut(failing, kv), /network/);
  assert.equal(readOptIn(kv).enabled, true);
});

test("corrupt storage reads as disabled", () => {
  const kv = memKV();
  kv.setItem("msh_careers_alerts_optin", "{bad");
  assert.equal(readOptIn(kv).enabled, false);
});
