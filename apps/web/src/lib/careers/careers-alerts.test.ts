import assert from "node:assert/strict";
import { test } from "node:test";
import { CAREERS_TOPIC_ID, type CareersAlertsApi, type KV, availableChannel, jobsInterestView, optIn, optOut, readOptIn, retryPending, setJobsInterest, stateForSession, switchView } from "./careers-alerts.ts";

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
    getOptIn: async (uid) => (calls.push(`get:${uid}`), { documentId: uid }),
    ...o,
  };
  return { api, calls };
}
const base = { locale: "en", platform: "web", isNative: false, now: () => new Date("2026-11-03T00:00:00Z") };

test("native push target subscribes to careers_updates and opt-out unsubscribes", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi({ pushTargetId: () => "t9" });
  const s = await optIn(api, kv, { ...base, isNative: true, userId: null });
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
  assert.equal(availableChannel(api, null, false), null);
  assert.equal(availableChannel(api, "u1", false), "account");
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

const conflict = Object.assign(new Error("Document already exists"), { code: 409 });

test("native without a push target yet records pending push_topic, no sign-in", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi();
  assert.equal(availableChannel(api, null, true), "push_topic");
  const s = await optIn(api, kv, { ...base, isNative: true, userId: null });
  assert.deepEqual([s.channel, s.pending, s.pendingReason], ["push_topic", true, "awaiting_push"]);
  assert.deepEqual(calls, []);
  let target: string | null = null;
  const later = { ...api, pushTargetId: () => target };
  assert.equal((await retryPending(later, kv, { ...base, isNative: true, userId: null })).pending, true);
  target = "t1";
  const done = await retryPending(later, kv, { ...base, isNative: true, userId: null });
  assert.equal(done.pending, undefined);
  assert.equal(done.subscriberId, "s1");
});

test("409 on save recovers the existing record (returning user never stuck pending)", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi({ saveOptIn: async () => { throw conflict; } });
  const s = await optIn(api, kv, { ...base, userId: "u1" });
  assert.deepEqual([s.enabled, s.pending, s.documentId], [true, undefined, "u1"]);
  assert.deepEqual(calls, ["get:u1"]);
});

test("pending reason reflects auth vs conflict vs outage", async () => {
  const auth = Object.assign(new Error("unauthorized"), { code: 401 });
  const a = fakeApi({ saveOptIn: async () => { throw auth; } }).api;
  assert.equal((await optIn(a, memKV(), { ...base, userId: "u1" })).pendingReason, "auth");
  const c = fakeApi({ saveOptIn: async () => { throw conflict; }, getOptIn: async () => { throw conflict; } }).api;
  assert.equal((await optIn(c, memKV(), { ...base, userId: "u1" })).pendingReason, "conflict");
  const u = fakeApi({ saveOptIn: async () => { throw new Error("Collection not found"); } }).api;
  assert.equal((await optIn(u, memKV(), { ...base, userId: "u1" })).pendingReason, "unavailable");
});

test("account state is cleared on logout or account switch; push state is kept", async () => {
  const kv = memKV();
  const { api } = fakeApi();
  await optIn(api, kv, { ...base, userId: "u1" });
  assert.equal(stateForSession(kv, "u1").enabled, true);
  assert.equal(stateForSession(kv, "u2").enabled, false);
  assert.equal(readOptIn(kv).enabled, false);
  await optIn(api, kv, { ...base, userId: "u1" });
  assert.equal(stateForSession(kv, null).enabled, false);
  kv.removeItem("msh_careers_alerts_optin");
  const p = fakeApi({ pushTargetId: () => "t" }).api;
  await optIn(p, kv, { ...base, isNative: true, userId: null });
  assert.equal(stateForSession(kv, null).enabled, true);
});

test("pending account retry does not run for a different user", async () => {
  const kv = memKV();
  const { api, calls } = fakeApi({ saveOptIn: async () => { throw new Error("down"); } });
  await optIn(api, kv, { ...base, userId: "u1" });
  calls.length = 0;
  await retryPending({ ...api, saveOptIn: async () => (calls.push("save"), { documentId: "x" }) }, kv, { ...base, userId: "u2" });
  assert.deepEqual(calls, []);
});

test("signed-out (or auth loading) hides account state without deleting storage", async () => {
  const kv = memKV();
  const { api } = fakeApi();
  await optIn(api, kv, { ...base, userId: "u1" });
  assert.equal(stateForSession(kv, null).enabled, false);
  assert.equal(readOptIn(kv).enabled, true, "storage kept");
  assert.equal(stateForSession(kv, "u1").enabled, true, "same user sees it again");
  assert.equal(stateForSession(kv, "u2").enabled, false);
  assert.equal(readOptIn(kv).enabled, false, "removed only on a real switch");
});

test("opt-out of a pending account request deletes by userId; 404 counts as done", async () => {
  const kv = memKV();
  const calls: string[] = [];
  const { api } = fakeApi({ saveOptIn: async () => { throw conflict; }, getOptIn: async () => { throw new Error("down"); } });
  await optIn(api, kv, { ...base, userId: "u1" });
  assert.equal(readOptIn(kv).documentId, undefined);
  await optOut({ ...api, deleteOptIn: async (id) => void calls.push(`del:${id}`) }, kv);
  assert.deepEqual(calls, ["del:u1"]);
  await optIn(api, kv, { ...base, userId: "u1" });
  const notFound = Object.assign(new Error("not found"), { code: 404 });
  assert.equal((await optOut({ ...api, deleteOptIn: async () => { throw notFound; } }, kv)).enabled, false);
  assert.equal(readOptIn(kv).enabled, false);
});

test("pending opt-in is never shown as on", () => {
  assert.deepEqual(switchView({ enabled: true, channel: "account", userId: "u1", pending: true, pendingReason: "auth" }, "u1"), { checked: false, pending: true });
  assert.deepEqual(switchView({ enabled: true, channel: "push_topic", pending: true }, null), { checked: false, pending: true });
  assert.deepEqual(switchView({ enabled: true, channel: "account", userId: "u1", documentId: "u1" }, "u1"), { checked: true, pending: false });
  assert.deepEqual(switchView({ enabled: true, channel: "account", userId: "u1", documentId: "u1" }, "u2"), { checked: false, pending: false });
  assert.deepEqual(switchView({ enabled: false }, "u1"), { checked: false, pending: false });
});

// ---- P4: "jobs" interest toggle ----
test("jobs interest: only on a synced account opt-in of the same user; on/off updates the record", async () => {
  const kv = memKV();
  const patches: string[] = [];
  const { api } = fakeApi({ updateOptIn: async (id, p) => void patches.push(`${id}:${p.interests.join(",")}`) });
  assert.equal(jobsInterestView(readOptIn(kv), "u1").available, false);
  await assert.rejects(setJobsInterest(api, kv, "u1", true), /not_available/);
  await optIn(api, kv, { ...base, userId: "u1" });
  assert.deepEqual(jobsInterestView(readOptIn(kv), "u1"), { available: true, checked: false });
  assert.equal(jobsInterestView(readOptIn(kv), "u2").available, false);
  await setJobsInterest(api, kv, "u1", true);
  assert.deepEqual(jobsInterestView(readOptIn(kv), "u1"), { available: true, checked: true });
  await setJobsInterest(api, kv, "u1", false);
  assert.deepEqual(patches, ["d1:jobs", "d1:"]);
  assert.equal(jobsInterestView(readOptIn(kv), "u1").checked, false);
});

test("jobs interest: push-topic opt-ins cannot use it; failed update keeps local state; returning user keeps interest", async () => {
  const push = fakeApi({ pushTargetId: () => "t1", updateOptIn: async () => {} });
  const kv = memKV();
  await optIn(push.api, kv, { ...base, isNative: true, userId: null });
  assert.equal(jobsInterestView(readOptIn(kv), null).available, false);
  const failing = fakeApi({ updateOptIn: async () => { throw Object.assign(new Error("x"), { code: 500 }); } });
  const kv2 = memKV();
  await optIn(failing.api, kv2, { ...base, userId: "u1" });
  await assert.rejects(setJobsInterest(failing.api, kv2, "u1", true));
  assert.equal(jobsInterestView(readOptIn(kv2), "u1").checked, false);
  const back = fakeApi({ saveOptIn: async () => { throw Object.assign(new Error("dup"), { code: 409 }); }, getOptIn: async (uid) => ({ documentId: uid, interests: ["jobs", "<script>"] }) });
  const kv3 = memKV();
  await optIn(back.api, kv3, { ...base, userId: "u1" });
  assert.deepEqual(readOptIn(kv3).interests, ["jobs"]);
});
