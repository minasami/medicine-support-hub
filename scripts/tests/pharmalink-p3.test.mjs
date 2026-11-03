// Pharmalink P3: fit signals, job suggestions, licence/profile checks, points, spam/duplicate flags.
import test from "node:test";
import assert from "node:assert/strict";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import { createHandler } from "../../functions/pharmalink-service/src/main.js";
import * as pl from "../../functions/pharmalink-service/src/pl-access.js";
import * as chk from "../../functions/pharmalink-service/src/onboarding-checks.js";
import * as p3 from "../../functions/pharmalink-service/src/p3.js";
import { runCron } from "../../functions/pharmalink-service/src/cron.js";
import { PHARMALINK_COLLECTIONS } from "../provision-pharmalink-collections.mjs";

const ACCOUNTS = { admin1: { labels: ["admin"], email: "admin@example.org" }, rec1: { email: "hr@acme-pharma.com" }, rec2: { email: "hr@beta-pharma.com" }, rec2b: { email: "ops@beta-pharma.com" } };
const resolveMx = async () => [{ exchange: "mx", priority: 10 }];
const DAY = 86_400_000;
function recorder() {
  const sent = { push: [], email: [] };
  return { sent, push: async (m) => (sent.push.push(m), {}), email: async (m) => (sent.email.push(m), {}) };
}
async function world({ p3on = true, notify = true } = {}) {
  const collections = { careers_alert_optins: { permissions: [], documents: [] } };
  for (const [id, perms] of Object.entries(pl.COLLECTION_PERMISSIONS)) collections[id] = { permissions: perms, documents: [] };
  const fa = fakeAppwrite({ collections, teams: {} });
  const deletes = [];
  fa.server.deleteDocument = async (...a) => { deletes.push(a); throw new Error("delete must never be called"); };
  const fetchAccount = async (jwt) => { const a = await fa.fetchAccount(jwt); return { ...a, labels: [], ...(ACCOUNTS[a.$id] || {}) }; };
  const notifier = recorder();
  const handler = createHandler(() => ({ db: fa.server, teams: fa.teams, storage: fa.storage, fetchAccount, resolveMx, notify, notifier, p3: p3on }));
  const call = (uid, body) => invoke(handler, { headers: { "x-appwrite-user-jwt": fa.jwtFor(uid) }, body });
  const ok = (r) => (assert.equal(r.status, 200, JSON.stringify(r.body)), r.body);
  const sub = ok(await call("rec1", { action: "submit_onboarding_request", company_name: "Acme Pharma", company_domain: "acme-pharma.com", documents: [...chk.REQUIRED_DOCUMENTS_PLACEHOLDER] }));
  const co = ok(await call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve" }));
  const raw = (c) => [...fa.raw(c).values()];
  return { fa, call, ok, notifier, deletes, company: co.company_id, raw };
}
const profile = (w, uid, extra = {}) => w.call(uid, { action: "upsert_profile", full_name: `Name ${uid}`, professional_type: "pharmacist", ...extra });
const publish = (w, extra = {}) => w.call("rec1", { action: "publish_job", company_id: w.company, title: "Hospital pharmacist", description: "Clinical pharmacy role in a Cairo hospital, rotating shifts.", employment_type: "full_time", workplace_type: "on_site", city: "Cairo", skills: ["dispensing", "clinical", "inventory", "english"], min_years_experience: 2, ...extra });
const steps = ["reviewing", "shortlisted", "interview", "accepted", "hired"];

test("flag off: every P3 action is 404 and apply/publish behave as before", async () => {
  const w = await world({ p3on: false });
  for (const action of ["my_applications", "submit_licence", "profile_check", "add_strength", "employer_confirm_employment", "review_points_entry", "dispute_points_entry", "public_badges", "list_review_queue", "review_queue_item"]) {
    assert.equal((await w.call("admin1", { action })).status, 404, action);
  }
  w.ok(await profile(w, "cand", { open_to_work: true, city: "Cairo", skills: ["clinical"] }));
  const job = w.ok(await publish(w));
  assert.equal(job.suggested, undefined);
  const app = w.ok(await w.call("cand", { action: "apply", job_id: job.job_id }));
  assert.equal(app.fit, undefined);
  assert.equal(w.notifier.sent.push.length, 0);
  assert.equal(p3.p3Enabled({}), false);
  assert.equal(p3.p3Enabled({ PHARMALINK_P3_ENABLED: "1" }), false);
});

test("fit signals are factual and identical for candidate and recruiter; recomputed on profile change", async () => {
  const w = await world();
  w.ok(await profile(w, "cand", { city: "cairo", skills: ["Clinical", "dispensing", "english"], years_experience: 3 }));
  const job = w.ok(await publish(w));
  const app = w.ok(await w.call("cand", { action: "apply", job_id: job.job_id }));
  assert.equal(app.fit.skills.text, "meets 3/4 listed skills");
  assert.equal(app.fit.city.match, true);
  assert.equal(app.fit.licence.status, "none");
  assert.equal(app.fit.experience.meets, true);
  const rec = w.ok(await w.call("rec1", { action: "list_applications", job_id: job.job_id })).applications[0].fit;
  const mine = w.ok(await w.call("cand", { action: "my_applications" })).applications[0].fit;
  assert.deepEqual(rec, mine);
  w.ok(await profile(w, "cand", { city: "Alexandria", skills: ["clinical"], years_experience: 1 }));
  const after = w.ok(await w.call("cand", { action: "my_applications" })).applications[0];
  assert.equal(after.fit.skills.text, "meets 1/4 listed skills");
  assert.equal(after.fit.city.match, false);
  assert.equal(after.status, "submitted");
  assert.ok(!Object.keys(after.fit).some((k) => /score|rank/i.test(k)));
});

test("list order ignores fit and points; nothing is filtered or status-changed automatically", async () => {
  const w = await world();
  w.ok(await profile(w, "weak", { city: "Aswan", skills: [], years_experience: 0 }));
  w.ok(await profile(w, "strong", { city: "Cairo", skills: ["dispensing", "clinical", "inventory", "english"], years_experience: 9 }));
  // give "strong" lots of granted points
  for (let i = 0; i < 5; i++) w.fa.raw(pl.C.points).set(`pt${i}`, { $id: `pt${i}`, user_id: "strong", action: "referral_hire_confirmed", ref_id: `r${i}`, points: 20, status: "granted", reason: "x", granted_by: "admin1", created_at: "2026-01-01T00:00:00Z" });
  const job = w.ok(await publish(w));
  w.ok(await w.call("weak", { action: "apply", job_id: job.job_id }));
  await new Promise((r) => setTimeout(r, 5));
  w.ok(await w.call("strong", { action: "apply", job_id: job.job_id }));
  const list = w.ok(await w.call("rec1", { action: "list_applications", job_id: job.job_id })).applications;
  assert.deepEqual(list.map((a) => a.profile_id), [w.raw(pl.C.profiles).find((p) => p.user_id === "weak").$id, w.raw(pl.C.profiles).find((p) => p.user_id === "strong").$id]);
  assert.equal(list.length, 2, "no filtering by fit");
  await runCron({ db: w.fa.server, notifier: w.notifier }, { dryRun: false, notify: true, p3: true });
  assert.deepEqual(w.raw(pl.C.applications).map((a) => a.status), ["submitted", "submitted"]);
});

test("job suggestions: open-to-work candidates who fit, at most once per day; candidate still decides", async () => {
  const w = await world();
  w.ok(await profile(w, "fit1", { open_to_work: true, city: "Cairo", skills: ["clinical"] }));
  w.ok(await profile(w, "closed", { open_to_work: false, city: "Cairo", skills: ["clinical"] }));
  w.ok(await profile(w, "off", { open_to_work: true, job_suggestions: false, city: "Cairo", skills: ["clinical"] }));
  w.ok(await profile(w, "nofit", { open_to_work: true, city: "Aswan", skills: ["marketing"] }));
  assert.equal(w.ok(await publish(w)).suggested, 1);
  assert.deepEqual(w.notifier.sent.push.map((p) => p.users), [["fit1"]]);
  assert.equal(w.ok(await publish(w, { title: "Clinical pharmacist 2" })).suggested, 0, "second job same day: no second message");
  assert.equal(w.raw(pl.C.applications).length, 0, "nobody is applied automatically");
  const off = await world({ notify: false });
  off.ok(await profile(off, "fit1", { open_to_work: true, city: "Cairo", skills: ["clinical"] }));
  assert.equal(off.ok(await publish(off)).suggested, 0);
});

test("licence checks never produce 'verified'; only an admin confirms", async () => {
  const pat = p3.licencePattern({});
  const files = [null, { mimeType: "application/pdf", sizeOriginal: 1000 }, { mimeType: "text/html", sizeOriginal: 10 }, { mimeType: "image/png", sizeOriginal: 99e6 }];
  for (const number of ["12345", "abc", "", "1".repeat(20)]) for (const file of files) {
    const r = p3.checkLicence({ number, file }, pat);
    assert.ok(p3.CHECK_RESULTS.includes(r.result));
    assert.ok(!JSON.stringify(r).includes("verified"));
  }
  assert.equal(p3.checkLicence({ number: "12345", file: files[1] }, pat).result, "format_ok");
  assert.equal(p3.checkLicence({ number: "AB-1", file: files[1] }, p3.licencePattern({ PHARMALINK_LICENCE_PATTERN: "^AB-\\d$" })).result, "format_ok");
  const w = await world();
  w.ok(await profile(w, "cand", { headline: "Pharmacist", summary: "Hospital pharmacist", city: "Cairo", skills: ["clinical"], years_experience: 3 }));
  w.fa.files.set("f1", { $id: "f1", mimeType: "application/pdf", sizeOriginal: 2048 });
  const sub = w.ok(await w.call("cand", { action: "submit_licence", licence_number: "123456", file_id: "f1", verification_status: "verified", licence_status: "confirmed_by_admin" }));
  assert.equal(sub.result, "format_ok");
  assert.equal(sub.licence_status, "submitted");
  const prof = () => w.raw(pl.C.profiles).find((p) => p.user_id === "cand");
  assert.equal(prof().licence_status, "submitted");
  assert.equal(prof().verification_status, "unverified");
  assert.equal(w.ok(await w.call("cand", { action: "submit_licence", licence_number: "x", file_id: "missing" })).result, "needs_review");
  assert.equal((await w.call("cand", { action: "review_queue_item", item_id: sub.review_item_id, decision: "accept" })).status, 403);
  const q = w.ok(await w.call("admin1", { action: "list_review_queue", kind: "licence" })).items;
  assert.equal(q.length, 2);
  const done = w.ok(await w.call("admin1", { action: "review_queue_item", item_id: sub.review_item_id, decision: "accept" }));
  assert.equal(prof().licence_status, "confirmed_by_admin");
  assert.ok(done.points_entry_id, "complete profile + admin-confirmed licence earns points");
  assert.ok(!JSON.stringify(w.ok(await w.call("cand", { action: "profile_check" }))).includes("verified"));
});

test("profile check reports completeness as format_ok / needs_review", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const r = w.ok(await w.call("cand", { action: "profile_check" }));
  assert.equal(r.result, "needs_review");
  assert.ok(r.missing.includes("licence") && r.missing.includes("city"));
});

test("incomplete-profile reminders: weekly, at most 3, dry run by default", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const n = recorder();
  const dry = await runCron({ db: w.fa.server, notifier: n }, { notify: true, p3: true });
  assert.deepEqual(dry.profileReminders.map((r) => r.status), ["planned"]);
  assert.equal(n.sent.push.length, 0);
  const t0 = Date.parse("2026-11-03T06:00:00Z");
  const run = (weeks, days = 0) => runCron({ db: w.fa.server, notifier: n }, { dryRun: false, notify: true, p3: true, now: new Date(t0 + weeks * 7 * DAY + days * DAY) });
  assert.equal((await run(0)).profileReminders[0].status, "sent");
  assert.equal((await run(0, 1)).profileReminders[0].status, "duplicate", "same week");
  await run(1); await run(2);
  assert.equal((await run(3)).profileReminders[0].status, "max_reached");
  assert.equal(n.sent.push.length, 3);
});

test("points: pending until admin, 50/day cap, never negative, reversible with audit, disputable", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const ids = [];
  for (let i = 0; i < 12; i++) ids.push(w.ok(await w.call("cand", { action: "add_strength", text: `Strength ${i}`, evidence_url: `https://example.org/cert/${i}`, points: 1000 })));
  const ledger = () => w.call("cand", { action: "my_points_ledger" });
  let entries = w.ok(await ledger()).entries;
  assert.equal(entries.reduce((n, e) => n + e.points, 0), pl.DAILY_POINTS_CAP);
  assert.ok(entries.every((e) => e.status === "pending" && e.points > 0));
  assert.equal(ids.filter((x) => x.points_entry_id === null).length, 2);
  assert.equal((await w.call("cand", { action: "add_strength", text: "x y z", evidence_url: "javascript:alert(1)" })).status, 400);
  // admin accepts one, rejects one
  w.ok(await w.call("admin1", { action: "review_points_entry", entry_id: ids[0].points_entry_id, decision: "accept" }));
  w.ok(await w.call("admin1", { action: "review_points_entry", entry_id: ids[1].points_entry_id, decision: "reject", reason: "evidence unrelated" }));
  assert.equal((await w.call("cand", { action: "review_points_entry", entry_id: ids[2].points_entry_id, decision: "accept" })).status, 403);
  // dispute -> admin reverses -> audited
  const d = w.ok(await w.call("cand", { action: "dispute_points_entry", entry_id: ids[0].points_entry_id, reason: "Please check this entry" }));
  assert.equal((await w.call("rec1", { action: "dispute_points_entry", entry_id: ids[0].points_entry_id, reason: "not mine" })).status, 404);
  w.ok(await w.call("admin1", { action: "review_queue_item", item_id: d.review_item_id, decision: "accept" }));
  entries = w.ok(await ledger()).entries;
  const byId = Object.fromEntries(entries.map((e) => [e.id, e]));
  assert.equal(byId[ids[0].points_entry_id].status, "reversed");
  assert.equal(byId[ids[1].points_entry_id].status, "reversed");
  assert.ok(entries.every((e) => e.points >= 0));
  const acts = w.raw(pl.C.audit).map((a) => a.action);
  for (const a of ["points.accept", "points.reject", "points.dispute", "review.dispute.accept"]) assert.ok(acts.includes(a), a);
});

test("mutual rule and self-confirmation hold for employer confirmations", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  assert.equal((await w.call("rec1", { action: "employer_confirm_employment", company_id: w.company, subject_user_id: "rec1" })).status, 403);
  const first = w.ok(await w.call("rec1", { action: "employer_confirm_employment", company_id: w.company, subject_user_id: "cand", role_title: "Pharmacist" }));
  assert.equal(first.mutual, false);
  assert.ok(first.points_entry_id);
  assert.equal(w.raw(pl.C.points).find((e) => e.$id === first.points_entry_id).status, "pending");
  w.ok(await w.call("cand", { action: "confirm_experience", subject_user_id: "rec1" }));
  const w2 = await world();
  w2.ok(await profile(w2, "cand"));
  w2.ok(await w2.call("cand", { action: "confirm_experience", subject_user_id: "rec1" }));
  const m = w2.ok(await w2.call("rec1", { action: "employer_confirm_employment", company_id: w2.company, subject_user_id: "cand" }));
  assert.equal(m.mutual, true);
  assert.equal(m.points_entry_id, null);
  assert.equal(pl.MUTUAL_CONFIRMATION_WINDOW_DAYS, 30);
});

test("ratings earn nothing; badges/levels are public but never a ranking or total", async () => {
  assert.ok(!Object.keys(pl.POINT_ACTIONS).some((a) => /rating|review_given|stars/i.test(a)));
  const w = await world();
  w.fa.raw(pl.C.points).set("g1", { $id: "g1", user_id: "cand", action: "referral_hire_confirmed", ref_id: "r", points: 30, status: "granted", reason: "x", created_at: "2026-01-01T00:00:00Z" });
  w.fa.raw(pl.C.points).set("p1", { $id: "p1", user_id: "cand", action: "verified_profile_completed", ref_id: "r2", points: 10, status: "pending", reason: "x", created_at: "2026-01-01T00:00:00Z" });
  const b = w.ok(await w.call("rec1", { action: "public_badges", user_id: "cand" }));
  assert.equal(b.level.id, "contributor");
  assert.deepEqual(b.badges.map((x) => x.id), ["referral_hire_confirmed"], "pending entries give no badge");
  assert.ok(!/points|total|rank|position/i.test(JSON.stringify(Object.keys(b))));
});

test("referral points on candidate-confirmed hire; payment fields never grant points or roles", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const job = w.ok(await publish(w));
  const app = w.ok(await w.call("cand", { action: "apply", job_id: job.job_id, referred_by: "friend", points: 999, paid: true }));
  const pay = { amount: 5000, currency: "EGP", paid: true, payment_id: "pi_1", role: "admin", points: 999 };
  for (const st of steps) w.ok(await w.call("rec1", { action: "set_application_status", application_id: app.application_id, to: st, ...pay }));
  assert.equal(w.raw(pl.C.points).filter((e) => e.user_id === "friend").length, 0, "nothing before the candidate confirms");
  w.ok(await w.call("cand", { action: "confirm_hire", application_id: app.application_id, ...pay }));
  const friend = w.raw(pl.C.points).filter((e) => e.user_id === "friend");
  assert.equal(friend.length, 1);
  assert.equal(friend[0].status, "granted");
  assert.equal(friend[0].points, pl.POINT_ACTIONS.referral_hire_confirmed);
  w.ok(await w.call("admin1", { action: "set_commission_terms", company_id: w.company, terms: { type: "flat", amount: 100, currency: "USD" }, ...pay }));
  assert.ok(w.raw(pl.C.points).every((e) => e.user_id !== "cand" || e.action !== "referral_hire_confirmed"));
  assert.ok(w.raw(pl.C.points).every((e) => e.points <= 20), "no body-supplied point values");
  assert.deepEqual(w.raw(pl.C.recruiters).map((r) => r.user_id), ["rec1"], "no role granted by payment or points");
  // self-referral earns nothing
  const w2 = await world();
  w2.ok(await profile(w2, "cand"));
  const j2 = w2.ok(await publish(w2));
  w2.ok(await w2.call("cand", { action: "apply", job_id: j2.job_id, referred_by: "cand" }));
  assert.equal(w2.raw(pl.C.applications)[0].referred_by, undefined);
});

test("SLA status-update points are pending, once per application", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const job = w.ok(await publish(w));
  const app = w.ok(await w.call("cand", { action: "apply", job_id: job.job_id }));
  for (const st of steps.slice(0, 3)) w.ok(await w.call("rec1", { action: "set_application_status", application_id: app.application_id, to: st }));
  const e = w.raw(pl.C.points).filter((x) => x.action === "company_sla_status_updates");
  assert.equal(e.length, 1);
  assert.equal(e[0].status, "pending");
});

test("spam/duplicate flags hold for an admin and never delete", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const good = w.ok(await publish(w));
  const dup = w.ok(await publish(w));
  assert.equal(dup.held, true, "duplicate title within 14 days");
  const spam = w.ok(await publish(w, { title: "Earn fast", description: "http://a.x http://b.x http://c.x http://d.x call now please" }));
  assert.equal(spam.held, true);
  const heldJob = w.fa.raw(pl.C.jobs).get(spam.job_id);
  assert.equal(heldJob.status, "published", "status is not changed by a flag");
  assert.ok(!heldJob.$permissions?.includes('read("any")'));
  assert.equal((await w.call("cand", { action: "apply", job_id: spam.job_id })).status, 409);
  // application spam
  const a = w.ok(await w.call("cand", { action: "apply", job_id: good.job_id, cover_note: "https://1.x https://2.x https://3.x https://4.x" }));
  assert.equal(a.held, true);
  assert.equal(w.ok(await w.call("rec1", { action: "list_applications", job_id: good.job_id })).applications.length, 0);
  // onboarding duplicate
  w.ok(await w.call("rec2", { action: "submit_onboarding_request", company_name: "Beta", company_domain: "beta-pharma.com", documents: [...chk.REQUIRED_DOCUMENTS_PLACEHOLDER] }));
  w.ok(await w.call("rec2b", { action: "submit_onboarding_request", company_name: "Beta", company_domain: "beta-pharma.com", documents: [...chk.REQUIRED_DOCUMENTS_PLACEHOLDER] }));
  const queue = w.ok(await w.call("admin1", { action: "list_onboarding_queue" })).requests;
  assert.deepEqual(queue.map((r) => r.held), [false, true]);
  // admin releases the application; keeps the spam job held
  const flags = w.ok(await w.call("admin1", { action: "list_review_queue", kind: "flag" })).items;
  assert.equal(flags.length, 3);
  const appFlag = flags.find((f) => f.payload.target === "application");
  const jobFlag = flags.find((f) => f.ref_id === spam.job_id);
  w.ok(await w.call("admin1", { action: "review_queue_item", item_id: appFlag.id, decision: "accept" }));
  w.ok(await w.call("admin1", { action: "review_queue_item", item_id: jobFlag.id, decision: "reject" }));
  assert.equal(w.ok(await w.call("rec1", { action: "list_applications", job_id: good.job_id })).applications.length, 1);
  assert.equal(w.fa.raw(pl.C.jobs).get(spam.job_id).held, true);
  assert.equal(w.raw(pl.C.jobs).length, 3);
  assert.equal(w.deletes.length, 0);
  assert.equal((await w.call("rec1", { action: "reopen_job", job_id: spam.job_id })).status, 409);
});

test("provisioning declares P3 fields and the review queue", () => {
  const col = (id) => PHARMALINK_COLLECTIONS.find((c) => c.id === id);
  assert.ok(col("pl_review_items"));
  for (const [c, k] of [["pl_jobs", "held"], ["pl_applications", "fit"], ["pl_applications", "applied_at"], ["pl_onboarding_requests", "flag_reasons"], ["pl_profiles", "licence_status"], ["pl_experience_confirmations", "by_employer"]]) assert.ok(col(c).attrs.find((a) => a.key === k), `${c}.${k}`);
  assert.ok(!PHARMALINK_COLLECTIONS.some((c) => c.create.length), "no client create");
});

test("r2: required indexes are declared", () => {
  const idx = (id) => PHARMALINK_COLLECTIONS.find((c) => c.id === id).indexes.map((i) => i[1].join(","));
  assert.ok(idx("pl_profiles").includes("open_to_work"));
  assert.ok(idx("pl_jobs").includes("company_id,published_at"));
  assert.ok(idx("pl_applications").includes("applicant_id,applied_at"));
  assert.ok(idx("pl_applications").includes("job_id,company_id,applied_at"));
  assert.ok(idx(pl.C.points).includes("user_id,status"));
  assert.ok(idx("pl_review_items").includes("status,created_at"));
});

test("r2: rejected licence is recorded; reject reason clamped; payload bounded; reminder link text", async () => {
  const w = await world();
  w.ok(await profile(w, "cand"));
  const sub = w.ok(await w.call("cand", { action: "submit_licence", licence_number: "123456" }));
  w.ok(await w.call("admin1", { action: "review_queue_item", item_id: sub.review_item_id, decision: "reject" }));
  assert.equal(w.raw(pl.C.profiles)[0].licence_status, "rejected");
  assert.ok(w.ok(await w.call("cand", { action: "profile_check" })).missing.includes("licence"));
  const s = w.ok(await w.call("cand", { action: "add_strength", text: "A".repeat(300), evidence_url: "https://example.org/" + "x".repeat(450) }));
  w.ok(await w.call("admin1", { action: "review_points_entry", entry_id: s.points_entry_id, decision: "reject", reason: "r".repeat(300) }));
  const e = w.raw(pl.C.points).find((x) => x.$id === s.points_entry_id);
  assert.ok(e.reason.length <= 300);
  for (const it of w.raw(pl.C.reviewItems)) { assert.ok(it.payload.length <= 4000); JSON.parse(it.payload); }
  const { boundPayload } = await import("../../functions/pharmalink-service/src/main.js");
  const big = JSON.stringify(boundPayload({ a: "x".repeat(9000), list: Array(50).fill("y".repeat(900)) }));
  assert.ok(big.length <= 4000);
  JSON.parse(big);
  const nt = await import("../../functions/pharmalink-service/src/notify.js");
  const m = nt.profileReminderMessages("u1", "w1");
  assert.ok(m.email.content.includes("Complete profile") && m.email.content.includes("أكمل ملفك"));
  assert.ok(!m.email.content.includes("View details"));
});
