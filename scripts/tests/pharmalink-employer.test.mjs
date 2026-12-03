// MedS Hub Jobs employer job-posting pilot (pharmalink-service, PHARMALINK_EMPLOYER_ENABLED).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeAppwrite, invoke } from "./rx-fake-appwrite.mjs";
import { createHandler, ACTION_NAMES } from "../../functions/pharmalink-service/src/main.js";
import * as pl from "../../functions/pharmalink-service/src/pl-access.js";
import * as em from "../../functions/pharmalink-service/src/employer.js";

const ACCOUNTS = { admin1: { labels: ["admin"], email: "admin@example.org" }, admin2: { labels: ["platform_admin"], email: "a2@example.org" }, emp: { email: "hr@nile-pharma.example" } };
const EMPLOYER_ACTIONS = ["submit_employer_job", "list_employer_job_queue", "review_employer_job", "close_employer_job"];
const FORM = Object.freeze({
  company_name: "Nile Pharmacy Group", contact_name: "Sara Adel", contact_email: "Sara@Nile-Pharma.example", title: "Community pharmacist",
  city: "Alexandria", requirements: ["BPharm", "Syndicate licence", "Evening shifts"], employment_type: "full_time", workplace_type: "on_site",
  consent: true, terms_version: em.EMPLOYER_TERMS_VERSION,
});

function world({ on = true, teams = { [pl.ADMIN_TEAM_ID]: ["teamadmin"] } } = {}) {
  const collections = {};
  for (const [id, perms] of Object.entries(pl.COLLECTION_PERMISSIONS)) collections[id] = { permissions: perms, documents: [] };
  const fa = fakeAppwrite({ collections, teams });
  fa.server.deleteDocument = async () => { throw new Error("delete must never be called"); };
  const fetchAccount = async (jwt) => { const a = await fa.fetchAccount(jwt); return { ...a, labels: [], ...(ACCOUNTS[a.$id] || {}) }; };
  const handler = createHandler(() => ({ db: fa.server, teams: fa.teams, fetchAccount, resolveMx: async () => [], employer: on }));
  const call = (uid, body) => invoke(handler, { headers: uid ? { "x-appwrite-user-jwt": fa.jwtFor(uid) } : {}, body });
  const ok = (r) => (assert.equal(r.status, 200, JSON.stringify(r.body)), r.body);
  const raw = (c) => [...fa.raw(c).values()];
  return { fa, call, ok, raw };
}
const submit = (w, extra = {}, uid = "emp") => w.call(uid, { action: "submit_employer_job", ...FORM, ...extra });

// ---- flag ----
test("flag off (default): every employer action is 404 and nothing is read or written", async () => {
  const w = world({ on: false });
  const before = w.fa.log.length;
  for (const action of EMPLOYER_ACTIONS) {
    for (const uid of ["emp", "admin1"]) assert.equal((await w.call(uid, { action, ...FORM, item_id: "x", decision: "approve", job_id: "x" })).status, 404, `${action} as ${uid}`);
  }
  assert.equal(w.fa.log.length, before);
  assert.equal(w.raw(pl.C.reviewItems).length + w.raw(pl.C.jobs).length + w.raw(pl.C.audit).length, 0);
  assert.equal(em.employerEnabled({}), false);
  assert.equal(em.employerEnabled({ PHARMALINK_EMPLOYER_ENABLED: "1" }), false);
  assert.equal(em.employerEnabled({ PHARMALINK_EMPLOYER_ENABLED: "TRUE" }), false);
  assert.equal(em.employerEnabled({ PHARMALINK_EMPLOYER_ENABLED: "true" }), true);
  const src = readFileSync(new URL("../../functions/pharmalink-service/src/main.js", import.meta.url), "utf8");
  assert.match(src, /employer: employerEnabled\(process\.env\)/);
});

test("sign-in is required to submit", async () => {
  const w = world();
  assert.equal((await submit(w, {}, null)).status, 401);
  assert.equal(w.raw(pl.C.reviewItems).length, 0);
});

// ---- form validation ----
test("form validation: required fields, email, requirements, consent and terms version", () => {
  assert.equal(em.validateEmployerJob(FORM).ok, true);
  const bad = (patch) => em.validateEmployerJob({ ...FORM, ...patch });
  assert.deepEqual(Object.keys(bad({ company_name: " " }).errors), ["company_name"]);
  assert.deepEqual(Object.keys(bad({ contact_name: "" }).errors), ["contact_name"]);
  assert.deepEqual(Object.keys(bad({ title: "ab" }).errors), ["title"]);
  assert.deepEqual(Object.keys(bad({ city: "" }).errors), ["city"]);
  for (const e of ["", "no-at", "a@b", "a b@c.com", "<x>@y.com", "a@-bad.com"]) assert.equal(bad({ contact_email: e }).errors?.contact_email, "invalid", e);
  assert.equal(bad({ requirements: [] }).errors.requirements, "required");
  assert.equal(bad({ requirements: ["  ", ""] }).errors.requirements, "required");
  assert.equal(bad({ requirements: Array.from({ length: 9 }, (_, i) => `Req ${i}`) }).errors.requirements, "too_many");
  assert.equal(bad({ consent: "true" }).errors.consent, "required");
  assert.equal(bad({ consent: undefined }).errors.consent, "required");
  assert.equal(bad({ terms_version: "old" }).errors.terms_version, "mismatch");
  const v = em.validateEmployerJob({ ...FORM, title: "<b>Pharmacist</b>\u0007", requirements: "BPharm\nbpharm\nLicence", employment_type: "bogus", workplace_type: "moon" }).value;
  assert.equal(v.title, "Pharmacist");
  assert.deepEqual(v.requirements, ["BPharm", "Licence"]);
  assert.equal(v.employment_type, "full_time");
  assert.equal(v.workplace_type, "on_site");
  assert.equal(v.contact_email, "sara@nile-pharma.example");
});

test("submit: a payload that would not fit pl_review_items.payload is refused, not truncated", async () => {
  const w = world();
  const long = Array.from({ length: 8 }, (_, i) => `${i}"${"\\\"".repeat(140)}`);
  const r = await submit(w, { requirements: long });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /too long/);
  assert.equal(w.raw(pl.C.reviewItems).length, 0);
});

test("requirements shorter than 2 characters are dropped", () => {
  assert.deepEqual(em.requirementList(["a", "ok", " b "]), ["ok"]);
});

test("submit: invalid form is 400 and writes nothing", async () => {
  const w = world();
  const r = await submit(w, { contact_email: "nope", consent: false });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /contact_email/);
  assert.match(r.body.error, /consent/);
  assert.equal(w.raw(pl.C.reviewItems).length, 0);
});

// ---- never direct publish ----
test("submit goes to admin review only: no pl_jobs document, admin-only permissions, body status/company/payment fields ignored", async () => {
  const w = world();
  const r = w.ok(await submit(w, { status: "published", company_id: "c1", posted_by: "admin1", commission_rate: 0, price: 1, held: false, subject_id: "admin1" }));
  assert.equal(r.status, "pending");
  assert.equal(w.raw(pl.C.jobs).length, 0);
  const [item] = w.raw(pl.C.reviewItems);
  assert.equal(item.kind, em.EMPLOYER_KIND);
  assert.equal(item.subject_id, "emp");
  assert.equal(item.ref_id, item.$id);
  assert.equal(item.status, "pending");
  assert.ok(item.$permissions.length > 0);
  assert.ok(item.$permissions.every((p) => p.includes("label:") || p.includes("team:")), JSON.stringify(item.$permissions));
  const payload = JSON.parse(item.payload);
  assert.equal(payload.contact_email, "sara@nile-pharma.example");
  assert.equal(payload.account_email, "hr@nile-pharma.example");
  assert.equal(payload.consent_version, em.EMPLOYER_TERMS_VERSION);
  assert.deepEqual(payload.terms, { type: "percent_first_month", rate: 15, upfront: 0, charged_only_after: "confirmed_hire" });
  for (const k of ["status", "company_id", "posted_by", "commission_rate", "price", "held", "subject_id"]) assert.equal(payload[k], undefined, k);
  // The submitter cannot read their own stored submission (contact details stay admin-only).
  assert.equal((await w.fa.asUser("emp").listDocuments("db", pl.C.reviewItems, [])).documents.length, 0);
});

test("anti-spam: at most 3 pending submissions per account", async () => {
  const w = world();
  for (let i = 0; i < em.MAX_PENDING_PER_ACCOUNT; i++) w.ok(await submit(w, { title: `Pharmacist ${i}` }));
  assert.equal((await submit(w, { title: "One more" })).status, 429);
  w.ok(await submit(w, {}, "emp2"));
});

// ---- admin-only approval ----
test("queue, approve, reject and close are admin-only (labels or admin team); per-item only", async () => {
  const w = world();
  const { submission_id } = w.ok(await submit(w));
  for (const uid of ["emp", "cand"]) {
    assert.equal((await w.call(uid, { action: "list_employer_job_queue" })).status, 403);
    assert.equal((await w.call(uid, { action: "review_employer_job", item_id: submission_id, decision: "approve" })).status, 403);
    assert.equal((await w.call(uid, { action: "close_employer_job", job_id: "x" })).status, 403);
  }
  // Forged admin claims in the body do nothing.
  assert.equal((await w.call("emp", { action: "review_employer_job", item_id: submission_id, decision: "approve", labels: ["admin"], is_admin: true })).status, 403);
  assert.equal(w.raw(pl.C.jobs).length, 0);
  // Bulk payloads are refused.
  assert.equal((await w.call("admin1", { action: "review_employer_job", item_id: [submission_id], decision: "approve" })).status, 400);
  assert.equal((await w.call("admin1", { action: "review_employer_job", item_ids: [submission_id], item_id: submission_id, decision: "approve" })).status, 400);
  const q = w.ok(await w.call("teamadmin", { action: "list_employer_job_queue" }));
  assert.equal(q.items.length, 1);
  assert.equal(q.items[0].contact_email, "sara@nile-pharma.example");
  assert.equal((await w.call("admin1", { action: "review_employer_job", item_id: submission_id, decision: "maybe" })).status, 400);
  const a = w.ok(await w.call("admin1", { action: "review_employer_job", item_id: submission_id, decision: "approve" }));
  assert.equal(a.status, "approved");
  assert.equal((await w.call("admin2", { action: "review_employer_job", item_id: submission_id, decision: "reject" })).status, 409);
  assert.equal(w.ok(await w.call("admin1", { action: "list_employer_job_queue" })).items.length, 0);
  const audits = w.raw(pl.C.audit).map((x) => x.action);
  assert.ok(audits.includes("employer_job.submit") && audits.includes("employer_job.approve"));
  w.ok(await w.call("admin2", { action: "close_employer_job", job_id: a.job_id }));
  assert.equal(w.fa.raw(pl.C.jobs).get(a.job_id).status, "closed");
  assert.equal((await w.call("admin2", { action: "close_employer_job", job_id: a.job_id })).status, 409);
});

test("duplicate or concurrent approve of the same submission yields exactly one pl_jobs document", async () => {
  const w = world();
  const { submission_id } = w.ok(await submit(w));
  const expectedId = em.approvedJobId(submission_id);
  assert.match(expectedId, /^j_ej[0-9a-f]+$/);
  assert.ok(expectedId.length <= 36);

  // Already-created job + item still pending (the window after create, before the status update, or a retried approve).
  const first = w.ok(await w.call("admin1", { action: "review_employer_job", item_id: submission_id, decision: "approve" }));
  assert.equal(first.job_id, expectedId);
  Object.assign(w.fa.raw(pl.C.reviewItems).get(submission_id), { status: "pending", reviewed_by: "", result: "" });
  const retry = w.ok(await w.call("admin2", { action: "review_employer_job", item_id: submission_id, decision: "approve" }));
  assert.equal(retry.status, "approved");
  assert.equal(retry.job_id, expectedId);
  assert.equal(w.raw(pl.C.jobs).length, 1);
  assert.equal(w.fa.raw(pl.C.reviewItems).get(submission_id).status, "accepted");

  // Two in-flight approves: both pass the pending check, then both try to create the same id.
  const { submission_id: id2 } = w.ok(await submit(w, { title: "Hospital pharmacist" }));
  const expected2 = em.approvedJobId(id2);
  const waiters = [];
  const origCreate = w.fa.server.createDocument.bind(w.fa.server);
  w.fa.server.createDocument = async (db, col, id, data, perms) => {
    if (col === pl.C.jobs) {
      await new Promise((resolve) => {
        waiters.push(resolve);
        if (waiters.length >= 2) waiters.splice(0).forEach((fn) => fn());
      });
    }
    return origCreate(db, col, id, data, perms);
  };
  const [r1, r2] = await Promise.all([
    w.call("admin1", { action: "review_employer_job", item_id: id2, decision: "approve" }),
    w.call("admin2", { action: "review_employer_job", item_id: id2, decision: "approve" }),
  ]);
  w.fa.server.createDocument = origCreate;
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.equal(r1.body.job_id, expected2);
  assert.equal(r2.body.job_id, expected2);
  const jobs = w.raw(pl.C.jobs).filter((j) => j.title === "Hospital pharmacist");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].$id, expected2);
});

test("an admin cannot approve their own submission; reject publishes nothing", async () => {
  const w = world();
  const own = w.ok(await submit(w, {}, "admin1"));
  assert.equal((await w.call("admin1", { action: "review_employer_job", item_id: own.submission_id, decision: "approve" })).status, 403);
  const r = w.ok(await w.call("admin2", { action: "review_employer_job", item_id: own.submission_id, decision: "reject", reason: "duplicate" }));
  assert.equal(r.status, "rejected");
  assert.equal(w.raw(pl.C.jobs).length, 0);
});

test("generic P3 review queue neither lists nor decides employer submissions", async () => {
  const w = world();
  const h = createHandler(() => ({ db: w.fa.server, teams: w.fa.teams, fetchAccount: async (jwt) => ({ ...(await w.fa.fetchAccount(jwt)), labels: ["admin"] }), employer: true, p3: true }));
  const { submission_id } = w.ok(await submit(w));
  const asAdmin = (body) => invoke(h, { headers: { "x-appwrite-user-jwt": w.fa.jwtFor("admin1") }, body });
  const list = await asAdmin({ action: "list_review_queue" });
  assert.equal(list.status, 200);
  assert.equal(list.body.items.length, 0);
  assert.equal((await asAdmin({ action: "review_queue_item", item_id: submission_id, decision: "accept" })).status, 409);
  // Employer items can never starve the P3 queue: the unfiltered query asks for P3 kinds only.
  w.fa.raw(pl.C.reviewItems).set("p3flag", { $id: "p3flag", kind: "flag", subject_id: "rec9", ref_id: "j9", payload: "{}", status: "pending", created_at: "2099-01-01T00:00:00.000Z", $permissions: [] });
  for (let i = 0; i < 120; i++) w.fa.raw(pl.C.reviewItems).set(`ej${i}`, { $id: `ej${i}`, kind: em.EMPLOYER_KIND, subject_id: `u${i}`, ref_id: `ej${i}`, payload: "{}", status: "pending", created_at: "2000-01-01T00:00:00.000Z", $permissions: [] });
  const list2 = await asAdmin({ action: "list_review_queue" });
  assert.deepEqual(list2.body.items.map((x) => x.id), ["p3flag"]);
  assert.equal(w.raw(pl.C.jobs).length, 0);
});

// ---- only approved reach /jobs; no candidate or contact data leaks ----
test("approved job is public with public fields only; pending/rejected never are", async () => {
  const w = world();
  const pending = w.ok(await submit(w, { title: "Pending role" }));
  const rejected = w.ok(await submit(w, { title: "Rejected role" }));
  const approved = w.ok(await submit(w, { title: "Approved role" }));
  w.ok(await w.call("admin1", { action: "review_employer_job", item_id: rejected.submission_id, decision: "reject" }));
  const a = w.ok(await w.call("admin1", { action: "review_employer_job", item_id: approved.submission_id, decision: "approve" }));
  void pending;
  const anon = w.fa.asUser("visitor");
  const jobs = (await anon.listDocuments("db", pl.C.jobs, [])).documents;
  assert.deepEqual(jobs.map((j) => j.title), ["Approved role"]);
  const job = jobs[0];
  assert.equal(job.$id, a.job_id);
  assert.equal(job.company_id, em.EMPLOYER_COMPANY_ID);
  assert.deepEqual(job.$permissions, ['read("any")']);
  const text = JSON.stringify(job).toLowerCase();
  for (const secret of ["sara", "nile-pharma.example", "hr@", "consent", "account_email", "rate"]) assert.ok(!text.includes(secret), `public job leaks ${secret}`);
  assert.equal((await anon.listDocuments("db", pl.C.reviewItems, [])).documents.length, 0);
  assert.equal((await anon.listDocuments("db", pl.C.audit, [])).documents.length, 0);
  const view = em.publicEmployerJob(job);
  assert.deepEqual(Object.keys(view).sort(), ["city", "company_name", "employment_type", "id", "published_at", "requirements", "title", "workplace_type"]);
  assert.deepEqual(view.requirements, ["BPharm", "Syndicate licence", "Evening shifts"]);
  assert.ok(Date.parse(job.closes_at) - Date.parse(job.published_at) === em.APPROVED_JOB_DAYS * 864e5);
});

test("publicEmployerJob drops recruiter jobs, held, closed and expired jobs", () => {
  const base = { $id: "j1", company_id: em.EMPLOYER_COMPANY_ID, status: "published", title: "T", company_name: "C", requirements: "- a" };
  assert.ok(em.publicEmployerJob(base));
  assert.equal(em.publicEmployerJob({ ...base, company_id: "acme" }), null);
  assert.equal(em.publicEmployerJob({ ...base, held: true }), null);
  assert.equal(em.publicEmployerJob({ ...base, status: "closed" }), null);
  assert.equal(em.publicEmployerJob({ ...base, status: "expired" }), null);
  assert.equal(em.publicEmployerJob({ ...base, closes_at: new Date(Date.now() - 1000).toISOString() }), null);
  assert.equal(em.publicEmployerJob(null), null);
});

test("no candidate data for employers: applications to pilot jobs are refused and recruiter actions cannot reach them", async () => {
  const w = world();
  const { submission_id } = w.ok(await submit(w));
  const { job_id } = w.ok(await w.call("admin1", { action: "review_employer_job", item_id: submission_id, decision: "approve" }));
  w.ok(await w.call("cand", { action: "upsert_profile", full_name: "Candidate One", professional_type: "pharmacist" }));
  assert.equal((await w.call("cand", { action: "apply", job_id })).status, 409);
  assert.equal(w.raw(pl.C.applications).length, 0);
  // The submitter has no recruiter grant: listing applications or closing the job is forbidden.
  assert.equal((await w.call("emp", { action: "list_applications", job_id })).status, 403);
  assert.equal((await w.call("emp", { action: "close_job", job_id })).status, 403);
  // No employer action returns profile or application data.
  for (const a of EMPLOYER_ACTIONS) assert.ok(ACTION_NAMES.includes(a));
  const src = readFileSync(new URL("../../functions/pharmalink-service/src/employer.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /pl_profiles|pl_applications|C\.profiles|C\.applications/);
});

test("no payment flow: no charge/invoice/checkout code in the employer pilot", () => {
  for (const f of ["../../functions/pharmalink-service/src/employer.js"]) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8").toLowerCase();
    for (const word of ["stripe", "paymob", "fawry", "checkout", "invoice(", "charge(", "card_number"]) assert.ok(!src.includes(word), `${f} mentions ${word}`);
  }
});

test("client and server terms version match", () => {
  const client = readFileSync(new URL("../../apps/web/src/lib/pharmalink/employer.ts", import.meta.url), "utf8");
  assert.ok(client.includes(`"${em.EMPLOYER_TERMS_VERSION}"`));
  assert.ok(client.includes(`"${em.EMPLOYER_COMPANY_ID}"`));
});
