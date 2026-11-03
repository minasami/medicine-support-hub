// Pharmalink P4: saved searches + alerts, SLA nudges, weekly digests (all behind PHARMALINK_P4_ENABLED).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import { createHandler } from "../../functions/pharmalink-service/src/main.js";
import * as pl from "../../functions/pharmalink-service/src/pl-access.js";
import * as chk from "../../functions/pharmalink-service/src/onboarding-checks.js";
import * as p4 from "../../functions/pharmalink-service/src/p4.js";
import { runCron } from "../../functions/pharmalink-service/src/cron.js";
import { PHARMALINK_COLLECTIONS } from "../provision-pharmalink-collections.mjs";
import { fetchSupabaseJobs, mapSupabaseJob, normalizeBaseUrl, pageUrl, planMigration } from "../migrate-supabase-jobs-to-pharmalink.mjs";

const ACCOUNTS = { admin1: { labels: ["admin"], email: "admin@example.org" }, rec1: { email: "hr@acme-pharma.com" } };
const resolveMx = async () => [{ exchange: "mx", priority: 10 }];
const DAY = 86_400_000;
const P4_ACTIONS = ["save_search", "list_saved_searches", "set_saved_search_alerts", "delete_saved_search"];
function recorder() {
  const sent = { push: [], email: [] };
  return { sent, push: async (m) => (sent.push.push(m), {}), email: async (m) => (sent.email.push(m), {}) };
}
async function world({ p4on = true } = {}) {
  const collections = { careers_alert_optins: { permissions: [], documents: [] } };
  for (const [id, perms] of Object.entries(pl.COLLECTION_PERMISSIONS)) collections[id] = { permissions: perms, documents: [] };
  const fa = fakeAppwrite({ collections, teams: {} });
  fa.server.deleteDocument = async () => { throw new Error("delete must never be called"); };
  const fetchAccount = async (jwt) => { const a = await fa.fetchAccount(jwt); return { ...a, labels: [], ...(ACCOUNTS[a.$id] || {}) }; };
  const notifier = recorder();
  const handler = createHandler(() => ({ db: fa.server, teams: fa.teams, storage: fa.storage, fetchAccount, resolveMx, notify: false, notifier, p3: true, p4: p4on }));
  const call = (uid, body) => invoke(handler, { headers: { "x-appwrite-user-jwt": fa.jwtFor(uid) }, body });
  const ok = (r) => (assert.equal(r.status, 200, JSON.stringify(r.body)), r.body);
  const sub = ok(await call("rec1", { action: "submit_onboarding_request", company_name: "Acme Pharma", company_domain: "acme-pharma.com", documents: [...chk.REQUIRED_DOCUMENTS_PLACEHOLDER] }));
  const co = ok(await call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve" }));
  const raw = (c) => [...fa.raw(c).values()];
  const set = (c, id, patch) => Object.assign(fa.raw(c).get(id), patch);
  return { fa, call, ok, notifier, company: co.company_id, raw, set };
}
const profile = (w, uid, extra = {}) => w.call(uid, { action: "upsert_profile", full_name: `Name ${uid}`, professional_type: "pharmacist", ...extra });
const publish = (w, extra = {}) => w.call("rec1", { action: "publish_job", company_id: w.company, title: "Hospital pharmacist", description: "Clinical pharmacy role in a Cairo hospital, rotating shifts.", employment_type: "full_time", workplace_type: "on_site", city: "Cairo", skills: ["clinical"], ...extra });
const cron = (w, o = {}) => runCron({ db: w.fa.server, notifier: w.notifier }, { p4: true, dryRun: false, notify: true, ...o });

test("flag off: P4 actions are 404, cron has no P4 section, and status_changed_at is not written", async () => {
  const w = await world({ p4on: false });
  for (const action of P4_ACTIONS) assert.equal((await w.call("cand", { action, keywords: ["x"] })).status, 404, action);
  w.ok(await profile(w, "cand"));
  const job = w.ok(await publish(w));
  const app = w.ok(await w.call("cand", { action: "apply", job_id: job.job_id }));
  w.ok(await w.call("rec1", { action: "set_application_status", application_id: app.application_id, to: "reviewing" }));
  assert.equal(w.raw(pl.C.applications)[0].status_changed_at, undefined);
  const r = await runCron({ db: w.fa.server, notifier: w.notifier }, { dryRun: false, notify: true });
  assert.equal(r.p4, null);
  assert.equal(p4.p4Enabled({}), false);
  assert.equal(p4.p4Enabled({ PHARMALINK_P4_ENABLED: "1" }), false);
  assert.equal(p4.p4Enabled({ PHARMALINK_P4_ENABLED: "true" }), true);
});

test("saved searches: public job fields only, owner-only, alerts opt-in, soft delete, max 10", async () => {
  const w = await world();
  assert.equal((await w.call("cand", { action: "save_search" })).status, 400);
  const s = w.ok(await w.call("cand", { action: "save_search", name: "<b>Cairo</b>", keywords: ["Clinical", "clinical", "x".repeat(99)], city: "Cairo", employment_type: "bogus", fit_min: 5, points: 9 })).search;
  assert.equal(s.alerts, false);
  assert.equal(s.employment_type, "");
  assert.deepEqual(s.keywords, ["clinical", "x".repeat(48)]);
  assert.ok(!s.name.includes("<"));
  const doc = w.raw(pl.C.savedSearches)[0];
  assert.equal(doc.fit_min, undefined);
  assert.equal(doc.points, undefined);
  assert.deepEqual(doc.$permissions.filter((p) => !p.includes("label:") && !p.includes("team:")), ['read("user:cand")']);
  assert.equal((await w.call("other", { action: "set_saved_search_alerts", search_id: s.id, alerts: true })).status, 404);
  w.ok(await w.call("cand", { action: "set_saved_search_alerts", search_id: s.id, alerts: true }));
  assert.equal(w.ok(await w.call("other", { action: "list_saved_searches" })).searches.length, 0);
  w.ok(await w.call("cand", { action: "delete_saved_search", search_id: s.id }));
  assert.equal(w.raw(pl.C.savedSearches)[0].status, "deleted");
  assert.equal(w.ok(await w.call("cand", { action: "list_saved_searches" })).searches.length, 0);
  for (let i = 0; i < 10; i++) w.ok(await w.call("cand", { action: "save_search", city: `C${i}` }));
  assert.equal((await w.call("cand", { action: "save_search", city: "x" })).status, 409);
});

test("matching is a yes/no filter: no score, no ordering, ignores held/closed jobs", () => {
  const job = { status: "published", title: "Clinical pharmacist", skills: ["icu"], city: "Cairo", employment_type: "full_time", workplace_type: "on_site" };
  assert.equal(p4.savedSearchMatches(job, { keywords: ["icu"], city: "cairo" }), true);
  assert.equal(p4.savedSearchMatches(job, { keywords: ["oncology"] }), false);
  assert.equal(p4.savedSearchMatches({ ...job, held: true }, { city: "Cairo" }), false);
  assert.equal(p4.savedSearchMatches({ ...job, status: "closed" }, { city: "Cairo" }), false);
  assert.equal(p4.savedSearchMatches({ ...job, city: "Giza", workplace_type: "remote" }, { city: "Cairo" }), true);
  assert.equal(typeof p4.savedSearchMatches(job, {}), "boolean");
});

test("saved-search alerts: opt-in only, status_alerts respected, one per user per day, dry run sends nothing", async () => {
  const w = await world();
  const a = w.ok(await w.call("cand", { action: "save_search", city: "Cairo", alerts: true })).search;
  w.ok(await w.call("cand", { action: "save_search", keywords: ["clinical"], alerts: true }));
  w.ok(await w.call("quiet", { action: "save_search", city: "Cairo" })); // alerts not turned on
  w.ok(await profile(w, "muted", { status_alerts: false }));
  w.ok(await w.call("muted", { action: "save_search", city: "Cairo", alerts: true }));
  w.ok(await publish(w));
  w.ok(await publish(w, { title: "Second clinical pharmacist" }));
  const dry = await cron(w, { dryRun: true });
  assert.deepEqual(dry.p4.savedSearchAlerts.find((x) => x.user_id === "cand"), { user_id: "cand", jobs: 2, status: "planned" });
  assert.equal(w.notifier.sent.push.length, 0);
  const r = await cron(w);
  const byUser = Object.fromEntries(r.p4.savedSearchAlerts.map((x) => [x.user_id, x.status]));
  assert.deepEqual(byUser, { cand: "sent", muted: "opted_out" });
  const pushes = w.notifier.sent.push.filter((p) => p.users?.includes("cand"));
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].body, /2 new job posts match/);
  assert.match(pushes[0].body, /تطابق بحثًا حفظته/);
  assert.equal(pushes[0].data.url, "https://medicinesupport.app/pharmalink/jobs");
  // second run on the same day: nothing new since the last run -> no alert
  const r2 = await cron(w);
  assert.equal(r2.p4.savedSearchAlerts.length, 0);
  assert.ok(a.id);
});

async function staleWorld(days) {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const job = w.ok(await publish(w));
  const app = w.ok(await w.call("cand", { action: "apply", job_id: job.job_id }));
  w.set(pl.C.applications, app.application_id, { applied_at: new Date(Date.now() - days * DAY).toISOString() });
  return { w, app: app.application_id };
}
test("SLA: no nudge before 7 days; recruiter nudge at 7; admin review item at 14; each once", async () => {
  const fresh = await staleWorld(3);
  assert.equal((await cron(fresh.w)).p4.slaNudges.length, 0);
  const s7 = await staleWorld(8);
  const r7 = await cron(s7.w);
  assert.deepEqual(r7.p4.slaNudges.map((x) => [x.applications, x.status]), [[1, "sent"]]);
  assert.equal(r7.p4.slaAdmin.length, 0);
  const nudge = s7.w.notifier.sent.push.find((p) => p.users?.includes("rec1") && /no status update/.test(p.body));
  assert.ok(nudge);
  assert.match(nudge.body, /لم يتم تحديث حالتها/);
  assert.equal((await cron(s7.w)).p4.slaNudges[0].status, "duplicate");
  const s14 = await staleWorld(15);
  const r14 = await cron(s14.w);
  assert.equal(r14.p4.slaAdmin[0].status, "created");
  const items = s14.w.raw(pl.C.reviewItems).filter((i) => i.kind === "sla");
  assert.equal(items.length, 1);
  assert.equal(items[0].ref_id, s14.app);
  assert.equal((await cron(s14.w)).p4.slaAdmin[0].status, "duplicate");
  assert.equal(s14.w.raw(pl.C.reviewItems).filter((i) => i.kind === "sla").length, 1);
  // nudges never change the application or reorder anything
  assert.equal(s14.w.raw(pl.C.applications)[0].status, "submitted");
  const listed = s14.w.ok(await s14.w.call("admin1", { action: "list_review_queue", kind: "sla" }));
  assert.equal(listed.items.length, 1);
});

test("a status update records status_changed_at and resets the SLA clock", async () => {
  const { w, app } = await staleWorld(10);
  w.ok(await w.call("rec1", { action: "set_application_status", application_id: app, to: "reviewing" }));
  assert.ok(w.raw(pl.C.applications)[0].status_changed_at);
  assert.equal((await cron(w)).p4.slaNudges.length, 0);
});

test("weekly digest: employer + candidate counts, fixed EN/AR, deduped per week, opt-out respected", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  w.ok(await profile(w, "muted", { status_alerts: false }));
  const job = w.ok(await publish(w));
  for (const u of ["cand", "muted"]) {
    const a = w.ok(await w.call(u, { action: "apply", job_id: job.job_id }));
    w.ok(await w.call("rec1", { action: "set_application_status", application_id: a.application_id, to: "reviewing" }));
  }
  const r = await cron(w);
  const emp = r.p4.weeklyDigest.find((d) => d.kind === "employer");
  assert.deepEqual([emp.received, emp.awaiting, emp.inProgress, emp.status], [2, 0, 2, "sent"]);
  const cands = Object.fromEntries(r.p4.weeklyDigest.filter((d) => d.kind === "candidate").map((d) => [d.user_id, d.status]));
  assert.deepEqual(cands, { cand: "sent", muted: "opted_out" });
  const mail = w.notifier.sent.email.find((e) => e.users.includes("cand") && /weekly/.test(e.subject));
  assert.match(mail.content, /dir="rtl"/);
  assert.ok(!mail.content.includes("Name cand"));
  const again = await cron(w);
  assert.ok(again.p4.weeklyDigest.every((d) => d.status !== "sent"));
});

test("no ranking, no secret scores, payment never writes pl_recruiters", async () => {
  const src = readFileSync(new URL("../../functions/pharmalink-service/src/p4.js", import.meta.url), "utf8");
  assert.ok(!/\.sort\(|orderDesc|score|rank/i.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
  assert.ok(!/(create|update)Document\(DB, C\.recruiters/.test(src));
  assert.ok(!/payment|stripe|invoice|charge/i.test(src.replace(/\/\*[\s\S]*?\*\//g, "")));
  const w = await world();
  const before = JSON.stringify(w.raw(pl.C.recruiters));
  for (const action of ["pay", "purchase", "checkout", "grant_recruiter_by_payment"]) assert.equal((await w.call("cand", { action, company_id: w.company })).status, 400, action);
  await cron(w);
  assert.equal(JSON.stringify(w.raw(pl.C.recruiters)), before);
});

test("provision script declares pl_saved_searches + status_changed_at (not applied by tests)", () => {
  const ss = PHARMALINK_COLLECTIONS.find((c) => c.id === "pl_saved_searches");
  assert.ok(ss);
  assert.deepEqual(ss.create, []);
  assert.ok(ss.indexes.some(([k]) => k === "alerts_status"));
  const keys = ss.attrs.map((a) => a.key);
  for (const forbidden of ["fit", "points", "score", "rank"]) assert.ok(!keys.includes(forbidden));
  assert.ok(PHARMALINK_COLLECTIONS.find((c) => c.id === "pl_applications").attrs.some((a) => a.key === "status_changed_at"));
  for (const c of Object.values(pl.C)) assert.ok(PHARMALINK_COLLECTIONS.some((x) => x.id === c), c);
});

test("Supabase jobs migration: maps published/closed jobs, reports conflicts, never writes in dry run", () => {
  const companies = [{ $id: "co1", name: "Acme Pharma", status: "active" }];
  const row = { id: "11111111-1111-1111-1111-111111111111", company_name: "ACME pharma", company_slug: "acme", title: "Pharmacist", description: "A".repeat(30), employment_type: "full_time", workplace_type: "remote", city: "Cairo", skills: ["a"], status: "published", published_at: "2026-10-01T00:00:00Z", closes_at: null };
  const m = mapSupabaseJob(row, companies);
  assert.equal(m.doc.company_id, "co1");
  assert.equal(m.doc.status, "published");
  assert.equal(m.doc.posted_by, "import:supabase");
  assert.match(m.id, /^sj/);
  assert.equal(mapSupabaseJob({ ...row, status: "draft" }, companies).skip, "draft");
  assert.equal(mapSupabaseJob({ ...row, company_name: "Nope" }, companies).conflict, "no_matching_company");
  assert.equal(mapSupabaseJob({ ...row, status: "archived" }, companies).doc.status, "closed");
  const plan = planMigration([row, { ...row, id: "2", status: "draft" }, { ...row, id: "3", company_name: "Nope" }], companies, new Set([m.id]));
  assert.deepEqual(plan.counts, { source: 3, mappable: 0, already_imported: 1, skipped: { draft: 1 }, conflicts: { no_matching_company: 1 } });
  assert.ok(!("docs" in plan.report));
});

test("r2: pl_saved_searches has the user_status_created index", () => {
  const ss = PHARMALINK_COLLECTIONS.find((c) => c.id === "pl_saved_searches");
  assert.deepEqual(ss.indexes.find(([k]) => k === "user_status_created")?.[1], ["user_id", "status", "created_at"]);
});

test("r2: migration strips trailing slashes and paginates with limit/offset", async () => {
  assert.equal(normalizeBaseUrl("https://x.supabase.co///"), "https://x.supabase.co");
  assert.equal(pageUrl("https://x.supabase.co/", 2000), "https://x.supabase.co/rest/v1/professional_job_posts?select=*&order=created_at.asc,id.asc&limit=1000&offset=2000");
  const calls = [];
  const fake = async (u, init) => {
    calls.push(u);
    assert.equal(init.headers.Range, undefined);
    const offset = Number(new URL(u).searchParams.get("offset"));
    return { ok: true, json: async () => Array.from({ length: offset === 0 ? 1000 : 3 }, (_, i) => ({ id: `${offset + i}` })) };
  };
  const rows = await fetchSupabaseJobs("https://x.supabase.co/", "k", fake);
  assert.equal(rows.length, 1003);
  assert.deepEqual(calls.map((u) => new URL(u).searchParams.get("offset")), ["0", "1000"]);
  assert.ok(calls.every((u) => !u.includes("co//rest")));
  await assert.rejects(fetchSupabaseJobs("https://x.supabase.co", "k", async () => ({ ok: false, status: 401 })), /HTTP 401/);
});

test("r2: careers status region is permanently mounted for aria-describedby", () => {
  const src = readFileSync(new URL("../../apps/web/src/components/careers-app-and-alerts.tsx", import.meta.url), "utf8");
  assert.match(src, /<p id=\{statusId\} role="status" aria-live="polite"/);
  assert.ok(!/\{msg && <p id=\{statusId\}/.test(src));
});
