// Server-side tests for functions/pharmalink-service (Pharmalink P1).
// Ported from the #298 AWS authorization/onboarding tests onto the Appwrite fake.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertAppwritePermissions } from "./appwrite-permission-rules.mjs";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import { createHandler, ACTION_NAMES } from "../../functions/pharmalink-service/src/main.js";
import * as pl from "../../functions/pharmalink-service/src/pl-access.js";
import * as chk from "../../functions/pharmalink-service/src/onboarding-checks.js";
import { PHARMALINK_COLLECTIONS } from "../provision-pharmalink-collections.mjs";

const ACCOUNTS = {
  admin1: { labels: ["admin"], email: "admin@example.org" },
  rec1: { email: "hr@acme-pharma.com" },
  rec2: { email: "hr@beta-pharma.com" },
  free: { email: "someone@gmail.com" },
  cand: { email: "cand@example.net" },
  cand2: { email: "cand2@example.net" },
};
const MX_OK = new Set(["acme-pharma.com", "beta-pharma.com", "gmail.com"]);
const resolveMx = async (d) => (MX_OK.has(d) ? [{ exchange: `mx.${d}`, priority: 10 }] : Promise.reject(new Error("ENOTFOUND")));
const DOCS = [...chk.REQUIRED_DOCUMENTS_PLACEHOLDER];

function setup() {
  const collections = {};
  for (const [id, perms] of Object.entries(pl.COLLECTION_PERMISSIONS)) collections[id] = { permissions: perms, documents: [] };
  const fa = fakeAppwrite({ collections, teams: { [pl.ADMIN_TEAM_ID]: ["teamadmin"] } });
  const fetchAccount = async (jwt) => {
    const a = await fa.fetchAccount(jwt);
    return { ...a, labels: [], ...(ACCOUNTS[a.$id] || {}) };
  };
  const handler = createHandler(() => ({ db: fa.server, teams: fa.teams, fetchAccount, resolveMx }));
  const call = (uid, body) => invoke(handler, { headers: uid ? { "x-appwrite-user-jwt": fa.jwtFor(uid) } : {}, body });
  return { fa, call, raw: (c) => [...fa.raw(c).values()] };
}
const ok = (r) => (assert.equal(r.status, 200, JSON.stringify(r.body)), r.body);

async function onboard(s, uid, name, domain, extra = {}) {
  const sub = ok(await s.call(uid, { action: "submit_onboarding_request", company_name: name, company_domain: domain, documents: DOCS }));
  return ok(await s.call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve", ...extra }));
}
async function world() {
  const s = setup();
  const a = await onboard(s, "rec1", "Acme Pharma", "acme-pharma.com");
  const b = await onboard(s, "rec2", "Beta Labs", "beta-pharma.com");
  const job = ok(await s.call("rec1", { action: "publish_job", company_id: a.company_id, title: "Medical rep", description: "Cairo territory, two years experience preferred.", employment_type: "full_time", workplace_type: "on_site" }));
  for (const c of ["cand", "cand2"]) ok(await s.call(c, { action: "upsert_profile", full_name: `Name ${c}`, professional_type: "medical_representative" }));
  const app = ok(await s.call("cand", { action: "apply", job_id: job.job_id, cover_note: "hi" }));
  return { ...s, A: a.company_id, B: b.company_id, recA: a.recruiter_id, job: job.job_id, app: app.application_id };
}
const to = (s, uid, app, status) => s.call(uid, { action: "set_application_status", application_id: app, to: status });
async function hire(w) {
  for (const st of ["reviewing", "shortlisted", "interview", "accepted", "hired"]) ok(await to(w, "rec1", w.app, st));
}

// ---- auth / spoofing ----
test("unauthenticated, forged JWT and unknown action are rejected", async () => {
  const s = setup();
  assert.equal((await s.call(null, { action: "apply" })).status, 401);
  assert.equal((await invoke(createHandler(() => ({ db: s.fa.server, teams: s.fa.teams, fetchAccount: s.fa.fetchAccount })), { headers: { "x-appwrite-user-jwt": "forged-token-forged-token-xx" }, body: { action: "apply" } })).status, 401);
  assert.equal((await s.call("cand", { action: "toString" })).status, 400);
  assert.equal((await s.call("cand", { action: "nope" })).status, 400);
});

test("body identity fields (user_id, applicant_id, requester_id, contact_email) are ignored", async () => {
  const w = await world();
  const r = ok(await w.call("cand2", { action: "apply", job_id: w.job, applicant_id: "cand", user_id: "cand" }));
  assert.equal(w.fa.raw(pl.C.applications).get(r.application_id).applicant_id, "cand2");
  const sub = ok(await w.call("free", { action: "submit_onboarding_request", company_name: "Gamma", company_domain: "gamma.example", contact_email: "ceo@gamma.example", requester_id: "rec1", documents: DOCS }));
  const req = w.fa.raw(pl.C.onboarding).get(sub.request_id);
  assert.equal(req.requester_id, "free");
  assert.equal(req.contact_email, "someone@gmail.com");
});

// ---- onboarding: admin only, checks never approve ----
test("onboarding checks are computed and shown, but the request stays pending", async () => {
  const s = setup();
  const good = ok(await s.call("rec1", { action: "submit_onboarding_request", company_name: "Acme Pharma", company_domain: "https://www.acme-pharma.com/", documents: DOCS }));
  assert.ok(good.checks.every((c) => c.pass), JSON.stringify(good.checks));
  assert.equal(good.status, "pending");
  const bad = ok(await s.call("free", { action: "submit_onboarding_request", company_name: "Acme Pharma S.A.E", company_domain: "nomx.invalid-domain.test", documents: [] }));
  const by = Object.fromEntries(bad.checks.map((c) => [c.id, c.pass]));
  assert.deepEqual(by, { email_domain_matches: false, not_free_mail: false, dns_mx_resolves: false, documents_present: false, not_duplicate: false });
  assert.equal(s.raw(pl.C.companies).length, 0, "no company until an admin approves");
  assert.equal(s.raw(pl.C.recruiters).length, 0, "no recruiter grant until an admin approves");
  const q = ok(await s.call("admin1", { action: "list_onboarding_queue" }));
  assert.equal(q.requests.length, 2);
  assert.ok(q.requests.every((r) => Array.isArray(r.checks) && r.checks.length === 5));
});

test("only admins (label or team) can list, approve, reject; non-admin self-enrolment denied", async () => {
  const s = setup();
  const sub = ok(await s.call("rec1", { action: "submit_onboarding_request", company_name: "Acme", company_domain: "acme-pharma.com", documents: DOCS }));
  for (const body of [{ action: "list_onboarding_queue" }, { action: "review_onboarding", request_id: sub.request_id, decision: "approve" }]) {
    assert.equal((await s.call("rec1", body)).status, 403);
    assert.equal((await s.call("cand", { ...body, labels: ["admin"], is_admin: true })).status, 403);
  }
  assert.equal(s.raw(pl.C.recruiters).length, 0);
  ok(await s.call("teamadmin", { action: "list_onboarding_queue" }));
  ok(await s.call("teamadmin", { action: "review_onboarding", request_id: sub.request_id, decision: "reject", reason: "docs" }));
  assert.equal(s.fa.raw(pl.C.onboarding).get(sub.request_id).status, "rejected");
  assert.equal((await s.call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve" })).status, 409);
});

test("an admin cannot approve their own onboarding request", async () => {
  const s = setup();
  const sub = ok(await s.call("admin1", { action: "submit_onboarding_request", company_name: "Self Co", company_domain: "example.org", documents: DOCS }));
  assert.equal((await s.call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve" })).status, 403);
});

test("approval creates company + recruiter grant and is audited", async () => {
  const w = await world();
  const co = w.fa.raw(pl.C.companies).get(w.A);
  assert.equal(co.status, "active");
  const g = w.raw(pl.C.recruiters).find((r) => r.company_id === w.A);
  assert.equal(g.user_id, "rec1");
  assert.equal(g.status, "active");
  assert.ok(w.raw(pl.C.audit).some((a) => a.action === "onboarding.approve" && a.company_id === w.A && a.actor_id === "admin1"));
});

// ---- commission terms ----
test("default commission terms are 15% of the first month's salary", async () => {
  assert.deepEqual(pl.DEFAULT_COMMISSION_TERMS, { type: "percent_first_month", rate: 15 });
  const w = await world();
  assert.deepEqual(JSON.parse(w.fa.raw(pl.C.companies).get(w.A).commission_terms), { type: "percent_first_month", rate: 15 });
  const attr = PHARMALINK_COLLECTIONS.find((c) => c.id === pl.C.companies).attrs.find((a) => a.key === "commission_terms");
  assert.equal(attr.default, JSON.stringify({ type: "percent_first_month", rate: 15 }));
});

test("flat-fee terms can be set only by an admin", async () => {
  const s = setup();
  const sub = ok(await s.call("rec1", { action: "submit_onboarding_request", company_name: "Acme", company_domain: "acme-pharma.com", documents: DOCS, commission_terms: { type: "flat", amount: 1, currency: "EGP" } }));
  assert.ok(!("commission_terms" in s.fa.raw(pl.C.onboarding).get(sub.request_id)), "requester-supplied terms are not stored");
  const ap = ok(await s.call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve", commission_terms: { type: "flat", amount: 5000, currency: "egp" } }));
  assert.deepEqual(JSON.parse(s.fa.raw(pl.C.companies).get(ap.company_id).commission_terms), { type: "flat", amount: 5000, currency: "EGP" });
  const flat = { type: "flat", amount: 1, currency: "EGP" };
  assert.equal((await s.call("rec1", { action: "set_commission_terms", company_id: ap.company_id, commission_terms: flat })).status, 403);
  ok(await s.call("admin1", { action: "set_commission_terms", company_id: ap.company_id, commission_terms: { type: "percent_first_month", rate: 15 } }));
  assert.equal((await s.call("admin1", { action: "set_commission_terms", company_id: ap.company_id, commission_terms: { type: "flat", amount: -1, currency: "EGP" } })).status, 400);
  assert.equal(pl.normalizeCommissionTerms({ type: "bogus" }), null);
  assert.ok(s.raw(pl.C.audit).some((a) => a.action === "company.commission_terms"));
});

// ---- cross-company / revoked ----
test("cross-company publish, list, review and close are denied", async () => {
  const w = await world();
  const desc = "A long enough description for a job post.";
  assert.equal((await w.call("rec2", { action: "publish_job", company_id: w.A, title: "Spoof", description: desc })).status, 403);
  assert.equal((await w.call("cand", { action: "publish_job", company_id: w.A, title: "Spoof", description: desc })).status, 403);
  assert.equal((await w.call("rec2", { action: "list_applications", job_id: w.job })).status, 403);
  assert.equal((await to(w, "rec2", w.app, "reviewing")).status, 403);
  assert.equal((await w.call("rec2", { action: "close_job", job_id: w.job })).status, 403);
  assert.equal(ok(await w.call("rec1", { action: "list_applications", job_id: w.job })).applications.length, 1);
});

test("revoked recruiter loses access and is not reactivated by a new approval", async () => {
  const w = await world();
  ok(await w.call("admin1", { action: "revoke_recruiter", recruiter_id: w.recA }));
  assert.equal((await w.call("rec1", { action: "list_applications", job_id: w.job })).status, 403);
  assert.equal((await w.call("rec1", { action: "publish_job", company_id: w.A, title: "Again", description: "A long enough description here." })).status, 403);
  const sub = ok(await w.call("rec1", { action: "submit_onboarding_request", company_name: "Acme Pharma", company_domain: "acme-pharma.com", documents: DOCS }));
  assert.equal((await w.call("admin1", { action: "review_onboarding", request_id: sub.request_id, decision: "approve" })).status, 409);
  assert.equal(w.fa.raw(pl.C.recruiters).get(w.recA).status, "revoked");
});

test("inactive company blocks its recruiters", async () => {
  const w = await world();
  w.fa.raw(pl.C.companies).get(w.A).status = "suspended";
  assert.equal((await w.call("rec1", { action: "list_applications", job_id: w.job })).status, 403);
});

// ---- jobs / applications ----
test("close and reopen; closed jobs refuse applications", async () => {
  const w = await world();
  ok(await w.call("rec1", { action: "close_job", job_id: w.job }));
  assert.equal((await w.call("rec1", { action: "close_job", job_id: w.job })).status, 409);
  assert.equal((await w.call("cand2", { action: "apply", job_id: w.job })).status, 409);
  ok(await w.call("rec1", { action: "reopen_job", job_id: w.job }));
  ok(await w.call("cand2", { action: "apply", job_id: w.job }));
  assert.ok(["job.close", "job.reopen"].every((a) => w.raw(pl.C.audit).some((x) => x.action === a)));
});

test("duplicate application is rejected (409)", async () => {
  const w = await world();
  assert.equal((await w.call("cand", { action: "apply", job_id: w.job })).status, 409);
  assert.equal(w.raw(pl.C.applications).length, 1);
});

test("status machine: no skipping, withdraw only by applicant, finals are final", async () => {
  const w = await world();
  assert.equal((await to(w, "rec1", w.app, "hired")).status, 409);
  assert.equal((await to(w, "rec1", w.app, "withdrawn")).status, 409);
  assert.equal((await w.call("cand2", { action: "withdraw", application_id: w.app })).status, 404);
  assert.equal((await w.call("rec1", { action: "withdraw", application_id: w.app })).status, 404);
  ok(await w.call("cand", { action: "withdraw", application_id: w.app }));
  assert.equal((await to(w, "rec1", w.app, "reviewing")).status, 409);
  assert.equal((await w.call("cand", { action: "withdraw", application_id: w.app })).status, 409);
});

// ---- payment never grants a role / candidates never charged / hired never changes a role ----
test("payment, role or company fields in the body never confer recruiter rights", async () => {
  const w = await world();
  const forged = { paid: true, payment_status: "paid", payment_id: "pay_1", role: "recruiter", roles: ["recruiter"], company_id: w.A, labels: ["admin"] };
  ok(await w.call("cand", { action: "upsert_profile", full_name: "Name cand", ...forged }));
  assert.equal((await w.call("cand", { action: "publish_job", ...forged, title: "X job", description: "A long enough description here." })).status, 403);
  assert.equal((await w.call("cand", { action: "list_applications", job_id: w.job, ...forged })).status, 403);
  assert.equal(w.raw(pl.C.recruiters).filter((r) => r.user_id === "cand").length, 0);
});

test("hired never changes a role or grant, and candidates are never charged", async () => {
  const w = await world();
  const before = JSON.stringify([...w.fa.raw(pl.C.recruiters).values()]);
  const teamsBefore = JSON.stringify(await w.fa.teams.isMember(pl.ADMIN_TEAM_ID, "cand"));
  await hire(w);
  ok(await w.call("cand", { action: "confirm_hire", application_id: w.app }));
  assert.equal(JSON.stringify([...w.fa.raw(pl.C.recruiters).values()]), before);
  assert.equal(JSON.stringify(await w.fa.teams.isMember(pl.ADMIN_TEAM_ID, "cand")), teamsBefore);
  const a = w.fa.raw(pl.C.applications).get(w.app);
  assert.equal(a.status, "hired");
  assert.ok(a.hired_at);
  assert.equal(a.hire_confirmed_by_candidate, true);
  assert.deepEqual(JSON.parse(a.commission_terms_ref).terms, { type: "percent_first_month", rate: 15 });
  // no payment / invoice collection exists or is written; no charge fields on candidate docs
  for (const c of Object.values(pl.C)) for (const d of w.raw(c)) for (const k of Object.keys(d)) assert.ok(!/price|amount_due|charge|invoice|payment/i.test(k), `${c}.${k}`);
  assert.ok(!Object.values(pl.C).some((c) => /pay|invoice/i.test(c)));
  assert.ok(!ACTION_NAMES.some((n) => /pay|charge|invoice|unlock/i.test(n)));
});

test("confirm_hire: only the applicant, only once, only after hired", async () => {
  const w = await world();
  assert.equal((await w.call("cand", { action: "confirm_hire", application_id: w.app })).status, 409);
  await hire(w);
  assert.equal((await w.call("rec1", { action: "confirm_hire", application_id: w.app })).status, 404);
  ok(await w.call("cand", { action: "confirm_hire", application_id: w.app }));
  assert.equal((await w.call("cand", { action: "confirm_hire", application_id: w.app })).status, 409);
});

// ---- no CRM access ----
test("recruiters get no CRM access: no team/label grants, no CRM collections or actions", async () => {
  const w = await world();
  assert.ok(!ACTION_NAMES.some((n) => /crm|lead|contact|deal|customer/i.test(n)));
  assert.ok(Object.values(pl.C).every((c) => c.startsWith("pl_")));
  const src = readFileSync(new URL("../../functions/pharmalink-service/src/main.js", import.meta.url), "utf8");
  assert.ok(!/crm_|createMembership|updateLabels/i.test(src));
  for (const d of w.raw(pl.C.recruiters)) assert.ok(d.$permissions.every((p) => !/crm/i.test(p)));
});

// ---- permissions / audit ----
test("admin document grants use only alphanumeric labels", () => {
  for (const set of [
    pl.adminRead(),
    pl.auditDocPermissions(),
    pl.heldDocPermissions(),
    pl.recruiterDocPermissions("rec1"),
  ]) {
    assert.ok(set.includes('read("label:admin")'));
    assert.equal(set.some((permission) => /label:(platform_admin|super_admin)/.test(permission)), false);
    assertAppwritePermissions(set);
  }
  assert.ok(pl.ADMIN_LABELS.includes("platform_admin"));
  assert.ok(pl.ADMIN_LABELS.includes("super_admin"));
});

test("every Pharmalink ACL builder emits valid Appwrite permissions", () => {
  const owner = "user1";
  const other = "user2";
  const sets = [
    pl.companyDocPermissions(),
    pl.jobDocPermissions(),
    pl.onboardingDocPermissions(owner),
    pl.applicationDocPermissions(owner),
    pl.profileDocPermissions(owner, "public"),
    pl.profileDocPermissions(owner, "private"),
    pl.pointsDocPermissions(owner),
    pl.confirmationDocPermissions(owner, other),
    pl.savedSearchDocPermissions(owner),
    pl.adminRead(),
    pl.auditDocPermissions(),
    pl.heldDocPermissions(),
    pl.recruiterDocPermissions(owner),
    ...Object.values(pl.COLLECTION_PERMISSIONS),
  ];
  for (const set of sets) assertAppwritePermissions(set);
  assert.deepEqual(pl.companyDocPermissions(), ['read("any")']);
  assert.deepEqual(pl.jobDocPermissions(), ['read("any")']);
  assert.deepEqual(pl.profileDocPermissions(owner, "public"), ['read("users")']);
  assert.ok(pl.onboardingDocPermissions(owner).includes(`read("user:${owner}")`));
  assert.ok(pl.applicationDocPermissions(owner).includes(`read("user:${owner}")`));
  assert.ok(pl.profileDocPermissions(owner, "private").includes(`read("user:${owner}")`));
  assert.ok(pl.pointsDocPermissions(owner).includes(`read("user:${owner}")`));
  assert.ok(pl.confirmationDocPermissions(owner, other).includes(`read("user:${owner}")`));
  assert.ok(pl.confirmationDocPermissions(owner, other).includes(`read("user:${other}")`));
  assert.ok(pl.savedSearchDocPermissions(owner).includes(`read("user:${owner}")`));
  assert.ok(Object.values(pl.COLLECTION_PERMISSIONS).every((perms) => perms.length === 0));
});

test("no client can write pl_* collections; audit + applications are not public", async () => {
  for (const perms of Object.values(pl.COLLECTION_PERMISSIONS)) assert.deepEqual(perms, []);
  const w = await world();
  assert.ok(w.raw(pl.C.audit).every((d) => !d.$permissions.some((p) => /"(any|users)"/.test(p))));
  assert.ok(w.raw(pl.C.applications).every((d) => !d.$permissions.some((p) => /"(any|users)"/.test(p))));
  await assert.rejects(w.fa.asUser("rec1").createDocument("medicine_support_hub", pl.C.recruiters, "x", { user_id: "rec1" }));
});

test("every state-changing action writes an audit record", async () => {
  const w = await world();
  await hire(w);
  ok(await w.call("cand", { action: "confirm_hire", application_id: w.app }));
  const actions = new Set(w.raw(pl.C.audit).map((a) => a.action));
  for (const a of ["onboarding.submit", "onboarding.approve", "job.publish", "profile.create", "application.submit", "application.reviewing", "application.hired", "application.hire_confirmed"]) assert.ok(actions.has(a), a);
});

test("onboarding check helpers", () => {
  assert.equal(chk.domainMatches("a@hr.acme.com", "acme.com"), true);
  assert.equal(chk.domainMatches("a@acme.com.evil.io", "acme.com"), false);
  assert.equal(chk.domainMatches("a@evilacme.com", "acme.com"), false);
  assert.equal(chk.isFreeMail("x@Gmail.com"), true);
  assert.equal(chk.normalizeDomain("HTTPS://www.Acme.com/jobs"), "acme.com");
});

// ---- contribution points (P1 data model) ----
test("no self-confirmation; mutual pair within window earns no points", async () => {
  const s = setup();
  assert.equal((await s.call("cand", { action: "confirm_experience", subject_user_id: "cand" })).status, 403);
  const c1 = ok(await s.call("cand", { action: "confirm_experience", subject_user_id: "cand2" }));
  const c2 = ok(await s.call("cand2", { action: "confirm_experience", subject_user_id: "cand" }));
  assert.ok(ok(await s.call("admin1", { action: "review_experience_confirmation", confirmation_id: c1.confirmation_id, decision: "accept" })).points_entry_id);
  assert.equal(ok(await s.call("admin1", { action: "review_experience_confirmation", confirmation_id: c2.confirmation_id, decision: "accept" })).points_entry_id, null);
  assert.equal((await s.call("cand", { action: "review_experience_confirmation", confirmation_id: c1.confirmation_id, decision: "accept" })).status, 403);
});

test("points are pending until admin review, then granted, reversible, and visible with reasons", async () => {
  const s = setup();
  const c = ok(await s.call("cand", { action: "confirm_experience", subject_user_id: "cand2" }));
  assert.equal(s.raw(pl.C.points).length, 0, "nothing before review");
  ok(await s.call("admin1", { action: "review_experience_confirmation", confirmation_id: c.confirmation_id, decision: "accept" }));
  const led = ok(await s.call("cand", { action: "my_points_ledger" })).entries;
  assert.equal(led.length, 1);
  assert.equal(led[0].status, "granted");
  assert.ok(led[0].reason);
  assert.equal(ok(await s.call("cand2", { action: "my_points_ledger" })).entries.length, 0);
  ok(await s.call("admin1", { action: "reverse_points", entry_id: led[0].id, reason: "dispute upheld" }));
  assert.equal(s.fa.raw(pl.C.points).get(led[0].id).status, "reversed");
  assert.ok(s.raw(pl.C.audit).some((a) => a.action === "points.reverse"));
});

test("daily points cap holds and no entry is ever negative", async () => {
  const s = setup();
  for (let i = 0; i < 8; i++) {
    const uid = `subj${i}`;
    const c = ok(await s.call("cand", { action: "confirm_experience", subject_user_id: uid }));
    ok(await s.call("admin1", { action: "review_experience_confirmation", confirmation_id: c.confirmation_id, decision: "accept" }));
  }
  const total = s.raw(pl.C.points).filter((d) => d.user_id === "cand").reduce((n, d) => n + d.points, 0);
  assert.equal(total, pl.DAILY_POINTS_CAP);
  assert.ok(s.raw(pl.C.points).every((d) => d.points > 0));
});

test("points never change list order, roles or recruiter visibility; ratings earn nothing", async () => {
  const w = await world();
  ok(await w.call("cand2", { action: "apply", job_id: w.job }));
  const before = ok(await w.call("rec1", { action: "list_applications", job_id: w.job })).applications.map((a) => a.id);
  const recBefore = JSON.stringify([...w.fa.raw(pl.C.recruiters).values()]);
  const c = ok(await w.call("cand", { action: "confirm_experience", subject_user_id: "subjX" }));
  ok(await w.call("admin1", { action: "review_experience_confirmation", confirmation_id: c.confirmation_id, decision: "accept" }));
  assert.deepEqual(ok(await w.call("rec1", { action: "list_applications", job_id: w.job })).applications.map((a) => a.id), before);
  assert.equal(JSON.stringify([...w.fa.raw(pl.C.recruiters).values()]), recBefore);
  const src = readFileSync(new URL("../../functions/pharmalink-service/src/main.js", import.meta.url), "utf8");
  assert.ok(!/order(Asc|Desc)\("points"\)/.test(src));
  assert.ok(!Object.keys(pl.POINT_ACTIONS).some((k) => /rating|review_given|payment|purchase/i.test(k)));
});

test("payment never grants points", async () => {
  const s = setup();
  ok(await s.call("cand", { action: "upsert_profile", full_name: "Name cand", paid: true, payment_id: "pay_1", points: 999 }));
  assert.equal((await s.call("cand", { action: "buy_points", amount: 100 })).status, 400);
  assert.equal(s.raw(pl.C.points).length, 0);
  assert.ok(!ACTION_NAMES.some((n) => /buy|purchase|redeem|exchange/i.test(n)));
});

test("invalid company domain is rejected with 400", async () => {
  const s = setup();
  for (const d of ["not a domain", "localhost", "acme", "-bad-.com", "a..com", "acme.c"]) {
    const r = await s.call("rec1", { action: "submit_onboarding_request", company_name: "Acme", company_domain: d, documents: DOCS });
    assert.equal(r.status, 400, d);
    assert.equal(r.body.error, "Invalid company domain");
  }
  assert.equal(s.raw(pl.C.onboarding).length, 0);
});

test("unexpected errors do not crash when error logger is missing", async () => {
  const handler = createHandler(() => ({ db: { listDocuments: async () => { throw new Error("boom"); } }, teams: {}, fetchAccount: async () => ({ $id: "u1", email: "a@acme-pharma.com" }) }));
  let out;
  const res = { json: (body, status) => (out = { body, status }) };
  await handler({ req: { method: "POST", headers: { "x-appwrite-user-jwt": "jwt.u1.xxxxxxxxxxxxxxxxxxxxxxxx" }, body: { action: "my_points_ledger" } }, res });
  assert.equal(out.status, 500);
});
