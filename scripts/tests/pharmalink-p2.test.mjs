// Pharmalink P2: status messages, job expiry, recruiter reminders, daily new-jobs alerts.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import { createHandler } from "../../functions/pharmalink-service/src/main.js";
import * as pl from "../../functions/pharmalink-service/src/pl-access.js";
import * as chk from "../../functions/pharmalink-service/src/onboarding-checks.js";
import * as nt from "../../functions/pharmalink-service/src/notify.js";
import { runCron } from "../../functions/pharmalink-service/src/cron.js";
import { createCronHandler } from "../../functions/pharmalink-service/src/cron-main.js";
import { PHARMALINK_COLLECTIONS, PHARMALINK_EXTRA_ATTRS } from "../provision-pharmalink-collections.mjs";

const ACCOUNTS = { admin1: { labels: ["admin"], email: "admin@example.org" }, rec1: { email: "hr@acme-pharma.com" }, cand: { email: "c@example.net" } };
const resolveMx = async () => [{ exchange: "mx", priority: 10 }];
const DAY = 86_400_000;

function recorder() {
  const sent = { push: [], email: [] };
  return { sent, push: async (m) => (sent.push.push(m), { $id: m.messageId }), email: async (m) => (sent.email.push(m), { $id: m.messageId }) };
}
async function world({ notify = true } = {}) {
  const collections = { [nt.CAREERS_OPTIN_COLLECTION_ID]: { permissions: [], documents: [] } };
  for (const [id, perms] of Object.entries(pl.COLLECTION_PERMISSIONS)) collections[id] = { permissions: perms, documents: [] };
  const fa = fakeAppwrite({ collections, teams: {} });
  const fetchAccount = async (jwt) => ({ ...(await fa.fetchAccount(jwt)), labels: [], ...(ACCOUNTS[(await fa.fetchAccount(jwt)).$id] || {}) });
  const notifier = recorder();
  const handler = createHandler(() => ({ db: fa.server, teams: fa.teams, fetchAccount, resolveMx, notify, notifier }));
  const call = (uid, body) => invoke(handler, { headers: { "x-appwrite-user-jwt": fa.jwtFor(uid) }, body });
  const ok = (r) => (assert.equal(r.status, 200, JSON.stringify(r.body)), r.body);
  const sub = ok(await call("rec1", { action: "submit_onboarding_request", company_name: "Acme Pharma", company_domain: "acme-pharma.com", documents: [...chk.REQUIRED_DOCUMENTS_PLACEHOLDER] }));
  const co = ok(await call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve" }));
  const job = ok(await call("rec1", { action: "publish_job", company_id: co.company_id, title: "Medical rep", description: "Cairo territory, two years experience preferred.", employment_type: "full_time", workplace_type: "on_site" }));
  ok(await call("cand", { action: "upsert_profile", full_name: "Cand One", professional_type: "pharmacist" }));
  const app = ok(await call("cand", { action: "apply", job_id: job.job_id, cover_note: "hi" }));
  return { fa, call, ok, notifier, job: job.job_id, app: app.application_id, company: co.company_id, raw: (c) => [...fa.raw(c).values()] };
}
const setJob = (w, patch) => Object.assign(w.fa.raw(pl.C.jobs).get(w.job), patch);

// ---- status messages ----
test("exactly one fixed EN/AR push + email per status change, to the candidate only", async () => {
  const w = await world();
  const steps = ["reviewing", "shortlisted", "interview", "accepted", "hired"];
  for (const st of steps) assert.equal(w.ok(await w.call("rec1", { action: "set_application_status", application_id: w.app, to: st })).notified, "sent");
  assert.equal(w.notifier.sent.push.length, steps.length);
  assert.equal(w.notifier.sent.email.length, steps.length);
  steps.forEach((st, i) => {
    const p = w.notifier.sent.push[i];
    assert.deepEqual(p.users, ["cand"]);
    assert.ok(p.body.includes(nt.STATUS_TEMPLATES[st].en) && p.body.includes(nt.STATUS_TEMPLATES[st].ar));
    assert.deepEqual(w.notifier.sent.email[i].users, ["cand"]);
  });
  assert.equal(new Set(w.notifier.sent.push.map((p) => p.messageId)).size, steps.length);
  assert.equal(w.raw(pl.C.notifications).length, steps.length);
});

test("recruiter free text is never included in any message", async () => {
  const w = await world();
  const evil = "CALL ME 0100 <script>alert(1)</script> http://evil.example";
  w.ok(await w.call("rec1", { action: "set_application_status", application_id: w.app, to: "reviewing", message: evil, note: evil, body: evil, text: evil }));
  const all = JSON.stringify(w.notifier.sent);
  for (const frag of ["CALL ME", "<script>", "evil.example"]) assert.ok(!all.includes(frag), frag);
  const expected = nt.statusMessages(w.app, "reviewing", "cand");
  assert.deepEqual(w.notifier.sent.push[0], expected.push);
  assert.deepEqual(w.notifier.sent.email[0], expected.email);
});

test("templates: every recruiter-reachable status has fixed EN/AR text; only allowlisted links", () => {
  for (const tos of Object.values(pl.RECRUITER_TRANSITIONS)) for (const st of tos) assert.ok(nt.STATUS_TEMPLATES[st]?.en && nt.STATUS_TEMPLATES[st]?.ar, st);
  assert.throws(() => nt.assertAllowedLink("https://evil.example/pharmalink"));
  assert.throws(() => nt.assertAllowedLink("http://medicinesupport.app/pharmalink"));
  assert.throws(() => nt.assertAllowedLink("https://medicinesupport.app/admin"));
  assert.throws(() => nt.assertAllowedLink("https://medicinesupport.app/pharmalinkevil"));
  const m = nt.statusMessages("a1", "declined", "u1");
  assert.match(m.email.content, /<div lang="ar" dir="rtl">/);
});

test("candidate opt-out (status_alerts=false) and flag off both send nothing; status still changes", async () => {
  const w = await world();
  w.ok(await w.call("cand", { action: "upsert_profile", full_name: "Cand One", professional_type: "pharmacist", status_alerts: false }));
  assert.equal(w.ok(await w.call("rec1", { action: "set_application_status", application_id: w.app, to: "reviewing" })).notified, "opted_out");
  assert.equal(w.notifier.sent.push.length + w.notifier.sent.email.length, 0);
  const off = await world({ notify: false });
  assert.equal(off.ok(await off.call("rec1", { action: "set_application_status", application_id: off.app, to: "reviewing" })).notified, "disabled");
  assert.equal(off.notifier.sent.push.length, 0);
  assert.equal(off.raw(pl.C.applications)[0].status, "reviewing");
});

test("a failed send never fails the status change", async () => {
  const w = await world();
  w.notifier.push = async () => { throw new Error("down"); };
  assert.equal(w.ok(await w.call("rec1", { action: "set_application_status", application_id: w.app, to: "reviewing" })).notified, "failed");
});

// ---- expiry ----
test("expiry: dry run changes nothing; real run expires + audits; second run is a no-op", async () => {
  const w = await world();
  setJob(w, { closes_at: new Date(Date.now() - 1000).toISOString() });
  const dry = await runCron({ db: w.fa.server }, {});
  assert.equal(dry.dryRun, true);
  assert.deepEqual(dry.expired, [w.job]);
  assert.equal(w.fa.raw(pl.C.jobs).get(w.job).status, "published");
  const r1 = await runCron({ db: w.fa.server }, { dryRun: false });
  assert.deepEqual(r1.expired, [w.job]);
  assert.equal(w.fa.raw(pl.C.jobs).get(w.job).status, "expired");
  const audits = () => w.raw(pl.C.audit).filter((a) => a.action === "job.expire");
  assert.equal(audits().length, 1);
  const r2 = await runCron({ db: w.fa.server }, { dryRun: false });
  assert.deepEqual(r2.expired, []);
  assert.equal(audits().length, 1);
});

test("recruiter can reopen an expired job only with a future closes_at", async () => {
  const w = await world();
  setJob(w, { closes_at: new Date(Date.now() - 1000).toISOString() });
  await runCron({ db: w.fa.server }, { dryRun: false });
  assert.equal((await w.call("rec1", { action: "reopen_job", job_id: w.job })).status, 400);
  assert.equal((await w.call("rec1", { action: "reopen_job", job_id: w.job, closes_at: "2000-01-01T00:00:00Z" })).status, 400);
  assert.equal((await w.call("rec1", { action: "close_job", job_id: w.job })).status, 409);
  const future = new Date(Date.now() + 10 * DAY).toISOString();
  assert.equal(w.ok(await w.call("rec1", { action: "reopen_job", job_id: w.job, closes_at: future })).status, "published");
  assert.equal(w.fa.raw(pl.C.jobs).get(w.job).closes_at, future);
});

// ---- reminders ----
test("reminders: closing-soon and open-30-days, at most one of each per job", async () => {
  const w = await world();
  const n = recorder();
  setJob(w, { closes_at: new Date(Date.now() + 2 * DAY).toISOString(), published_at: new Date(Date.now() - 31 * DAY).toISOString() });
  const plan = await runCron({ db: w.fa.server, notifier: n }, { notify: true });
  assert.deepEqual(plan.reminders.map((r) => r.status), ["planned", "planned"]);
  assert.equal(n.sent.push.length, 0, "dry run sends nothing");
  const r1 = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true });
  assert.deepEqual(r1.reminders.map((r) => `${r.kind}:${r.status}`), ["closing_soon:sent", "open_30_days:sent"]);
  assert.deepEqual(n.sent.push[0].users, ["rec1"]);
  const r2 = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true });
  assert.deepEqual(r2.reminders.map((r) => r.status), ["duplicate", "duplicate"]);
  assert.equal(n.sent.push.length, 2);
  assert.equal(n.sent.email.length, 2);
});

test("no reminders for a fresh job far from closing; flag off sends nothing", async () => {
  const w = await world();
  const n = recorder();
  setJob(w, { closes_at: new Date(Date.now() + 20 * DAY).toISOString() });
  assert.deepEqual((await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true })).reminders, []);
  const before = n.sent.push.length; // the first run sent today's digest
  setJob(w, { closes_at: new Date(Date.now() + DAY).toISOString() });
  const off = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: false });
  assert.equal(off.reminders[0].status, "planned");
  assert.equal(n.sent.push.length, before);
});

test("reminders: duplicate recruiter grant rows produce each user once", async () => {
  const w = await world();
  const n = recorder();
  const rec = w.raw(pl.C.recruiters).find((r) => r.user_id === "rec1");
  w.fa.raw(pl.C.recruiters).set("dup1", { ...rec, $id: "dup1" });
  setJob(w, { closes_at: new Date(Date.now() + DAY).toISOString() });
  await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true });
  const rem = n.sent.email.find((e) => e.content.includes("closes in 3 days"));
  assert.deepEqual(rem.users, ["rec1"]);
  assert.deepEqual(n.sent.push.find((p) => p.users).users, ["rec1"]);
});

test("email link text is descriptive and Arabic count wording uses +N أخرى", () => {
  assert.match(nt.statusMessages("a", "reviewing", "u").email.content, />View details<\/a>.*/s);
  assert.match(nt.statusMessages("a", "reviewing", "u").email.content, />عرض التفاصيل<\/a>/);
  const jobs = Array.from({ length: 7 }, (_, i) => ({ title: `T${i}`, company_name: "C" }));
  const [e] = nt.jobDigest(jobs, "d").emails(["u"]);
  assert.match(e.content, />View job posts<\/a>/);
  assert.match(e.content, />عرض إعلانات التوظيف<\/a>/);
  assert.match(e.content, /\+2 أخرى/);
});

test("pharmalink-cron has the messaging write scope", async () => {
  const { readFileSync } = await import("node:fs");
  const f = JSON.parse(readFileSync(new URL("../../appwrite.json", import.meta.url))).functions.find((x) => x.$id === "pharmalink-cron");
  assert.ok(f.scopes.includes("messages.write"));
  assert.equal(f.execute.length, 0);
});

// ---- daily new-jobs digest ----
function optin(w, id, interests) {
  w.fa.raw(nt.CAREERS_OPTIN_COLLECTION_ID).set(id, { $id: id, user_id: id, channel: "account", locale: "en", platform: "web", source: "t", ...(interests ? { interests } : {}) });
}
test("digest: one push to careers_updates + email only to opt-ins with the jobs interest; throttled", async () => {
  const w = await world();
  const n = recorder();
  optin(w, "u_jobs", ["jobs"]);
  optin(w, "u_careers_only", null);
  optin(w, "u_other", ["other"]);
  const r1 = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true });
  assert.equal(r1.digest.status, "sent");
  assert.equal(n.sent.push.length, 1);
  assert.deepEqual(n.sent.push[0].topics, [nt.CAREERS_TOPIC_ID]);
  assert.equal(n.sent.email.length, 1);
  assert.deepEqual(n.sent.email[0].users, ["u_jobs"]);
  assert.match(n.sent.email[0].content, /Medical rep/);
  // opt-out: deleting the opt-in removes the user from later digests
  w.fa.raw(nt.CAREERS_OPTIN_COLLECTION_ID).delete("u_jobs");
  const r2 = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true, now: new Date(Date.now() + 60_000) });
  assert.equal(r2.digest, null, "nothing new since the last successful digest");
  assert.equal(n.sent.push.length, 1);
});

test("digest: same calendar day sends once; next day sends even <24h later; skipped days are not lost", async () => {
  const w = await world();
  const n = recorder();
  optin(w, "u_jobs", ["jobs"]);
  const d0 = new Date("2026-11-03T06:05:00Z");
  setJob(w, { published_at: "2026-11-03T05:00:00Z", closes_at: "2026-12-30T00:00:00Z" });
  assert.equal((await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true, now: d0 })).digest.status, "sent");
  // a second job later the same day: same-day re-run is a duplicate, not a second alert
  const j2 = "job_two";
  w.fa.raw(pl.C.jobs).set(j2, { ...w.fa.raw(pl.C.jobs).get(w.job), $id: j2, title: "Pharmacist", published_at: "2026-11-03T09:00:00Z" });
  assert.equal((await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true, now: new Date("2026-11-03T10:00:00Z") })).digest.status, "duplicate");
  // jitter: next day's run starts 23h58m after the last success — still sends
  w.fa.raw(pl.C.notifications).get("digest_last").claimed_at = "2026-11-03T06:05:00Z";
  const day1 = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true, now: new Date("2026-11-04T06:03:00Z") });
  assert.equal(day1.digest.status, "sent");
  assert.equal(day1.digest.jobs, 1, "job_two (published after the last success) is included");
  // skipped cycle: no run on Nov 5; Nov 6 covers everything since the Nov 4 success
  w.fa.raw(pl.C.jobs).set("job_three", { ...w.fa.raw(pl.C.jobs).get(w.job), $id: "job_three", published_at: undefined, $createdAt: "2026-11-05T12:00:00Z" });
  const day3 = await runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true, now: new Date("2026-11-06T06:00:00Z") });
  assert.equal(day3.digest.status, "sent");
  assert.equal(day3.digest.jobs, 1, "job_three via $createdAt fallback, from the skipped day");
  assert.equal(n.sent.push.length, 3);
});

test("digest escapes job fields and batches email at 100 users", () => {
  const d = nt.jobDigest([{ title: "<img src=x onerror=alert(1)>", company_name: "A&B", city: "Cairo" }], "2026-11-03");
  const [e] = d.emails(["u"]);
  assert.ok(!e.content.includes("<img"));
  assert.equal(d.emails(Array.from({ length: 250 }, (_, i) => `u${i}`)).length, 3);
  assert.equal(nt.jobDigest([], "x"), null);
});

// ---- wiring ----
test("cron handler defaults: dry run and notifications off", async () => {
  const w = await world();
  setJob(w, { closes_at: new Date(Date.now() - 1000).toISOString() });
  const n = recorder();
  let out;
  await createCronHandler(() => ({ db: w.fa.server, notifier: n }), {})({ res: { json: (b, s = 200) => (out = { b, s }) } });
  assert.equal(out.s, 200);
  assert.equal(out.b.report.dryRun, true);
  assert.equal(out.b.report.notify, false);
  assert.equal(w.fa.raw(pl.C.jobs).get(w.job).status, "published");
  assert.equal(nt.notificationsEnabled({}), false);
  assert.equal(nt.notificationsEnabled({ PHARMALINK_NOTIFICATIONS_ENABLED: "1" }), false);
});

test("provisioning declares P2 state collection and the optional jobs interest", () => {
  assert.ok(PHARMALINK_COLLECTIONS.find((c) => c.id === pl.C.notifications));
  assert.ok(PHARMALINK_COLLECTIONS.find((c) => c.id === pl.C.profiles).attrs.find((a) => a.key === "status_alerts"));
  const x = PHARMALINK_EXTRA_ATTRS.find((e) => e.collection === nt.CAREERS_OPTIN_COLLECTION_ID);
  assert.equal(x.attrs[0].key, "interests");
  assert.equal(x.attrs[0].required, false);
});

test("user-facing message copy uses the MedS Hub Jobs name (EN + AR) and never the old brand", () => {
  const strip = (o) => JSON.stringify(o).replace(/https:\/\/medicinesupport\.app\/pharmalink[^\s"'<>\\]*/g, ""); // routes stay /pharmalink/*
  const builders = {
    ...Object.fromEntries(Object.keys(nt.STATUS_TEMPLATES).map((st) => [`status:${st}`, nt.statusMessages("app1", st, "u1")])),
    profile: nt.profileReminderMessages("u1", "w1"),
    suggestions: nt.suggestionMessages("u1", "d1"),
    slaNudge: nt.slaNudgeMessages("c1", ["u1"], 2, 3, "w1"),
    employerDigest: nt.employerDigestMessages("c1", ["u1"], { received: 1, awaiting: 1, inProgress: 1 }, "w1"),
    candidateDigest: nt.candidateDigestMessages("u1", { updated: 1, open: 1 }, "w1"),
  };
  for (const [name, msg] of Object.entries(builders)) {
    assert.ok(msg, `${name} builds`);
    const text = strip(msg);
    assert.ok(!/pharma[\s-]?link/i.test(text), `${name}: old EN brand absent`);
    assert.ok(!/فارما[\s-]?لينك/.test(text), `${name}: old AR brand absent`);
    const email = msg.email?.content;
    assert.match(email, /<div lang="en"[^>]*>[\s\S]*MedS Hub Jobs[\s\S]*<div lang="ar"[^>]*>[\s\S]*MedS Hub Jobs/, `${name}: brand in EN and AR email blocks`);
  }
});
