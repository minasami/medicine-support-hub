import assert from "node:assert/strict";
import { test } from "node:test";
import { CAREERS_TOPIC_ID, type CareersAlertsApi, type KV, isValidEmail, optIn, optOut, readOptIn } from "./careers-alerts.ts";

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
    saveOptIn: async (d) => (calls.push(`save:${d.channel}:${d.user_id ?? d.email}`), { documentId: "d1" }),
    deleteOptIn: async (id) => void calls.push(`del:${id}`),
    ...o,
  };
  return { api, calls };
}
const base = { locale: "en", platform: "web", now: () => new Date("2026-11-03T00:00:00Z") };

test("native push target subscribes to careers_updates topic", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi({ pushTargetId: () => "t9" });
  const s = await optIn(api, kv, { ...base, userId: "u1" });
  assert.equal(s.channel, "push_topic");
  assert.deepEqual(calls, [`sub:${CAREERS_TOPIC_ID}:t9`]);
  assert.equal(readOptIn(kv).enabled, true);
  await optOut(api, kv);
  assert.deepEqual(calls.at(-1), `unsub:${CAREERS_TOPIC_ID}:s1`);
  assert.equal(readOptIn(kv).enabled, false);
});

test("topic failure falls back to account opt-in", async () => {
  const { api, calls } = fakeApi({ pushTargetId: () => "t9", subscribeTopic: async () => { throw new Error("404"); } });
  const s = await optIn(api, memKV(), { ...base, userId: "u1" });
  assert.equal(s.channel, "account");
  assert.deepEqual(calls, ["save:account:u1"]);
});

test("anonymous requires a valid email", async () => {
  const { api } = fakeApi();
  await assert.rejects(optIn(api, memKV(), { ...base, userId: null }), /email_required/);
  await assert.rejects(optIn(api, memKV(), { ...base, userId: null, email: "nope" }), /invalid_email/);
  const s = await optIn(api, memKV(), { ...base, userId: null, email: " a@b.co " });
  assert.equal(s.channel, "email");
  assert.equal(s.email, "a@b.co");
  assert.ok(isValidEmail("x@y.org") && !isValidEmail("x@y"));
});

test("unprovisioned collection keeps a pending local opt-in", async () => {
  const kv = memKV();
  const { api } = fakeApi({ saveOptIn: async () => { throw new Error("Collection not found"); } });
  const s = await optIn(api, kv, { ...base, userId: "u1" });
  assert.equal(s.pending, true);
  assert.equal(readOptIn(kv).enabled, true);
});

test("corrupt storage reads as disabled", () => {
  const kv = memKV();
  kv.setItem("msh_careers_alerts_optin", "{bad");
  assert.equal(readOptIn(kv).enabled, false);
});
