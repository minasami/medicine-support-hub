/**
 * pharmalink-service — the ONLY writer of every pl_* collection (structure follows marketplace-service).
 * Caller identity comes from a verified session JWT; ids, roles, payment or company fields in the body
 * are never trusted. Every state change writes a pl_audit record.
 *
 * Candidate / any signed-in user:
 *   { action: "submit_onboarding_request", company_name, company_domain, documents[], notes? }  (runs automatic checks; never approves)
 *   { action: "upsert_profile", full_name, headline?, professional_type, summary?, city?, country?, years_experience?, skills[]?, open_to_work?, visibility? }
 *   { action: "apply", job_id, cover_note? }            { action: "withdraw", application_id }
 *   { action: "confirm_hire", application_id }           (candidate confirms a `hired` status; data only, nothing is charged)
 * Recruiter (active pl_recruiters grant for the company):
 *   { action: "publish_job", company_id, title, description, requirements?, employment_type, workplace_type, city?, country?, skills[]?, closes_at? }
 *   { action: "close_job" | "reopen_job", job_id }
 *   { action: "list_applications", job_id }
 *   { action: "set_application_status", application_id, to }
 * Admin only (labels admin / platform_admin / super_admin or team PHARMALINK_ADMIN_TEAM_ID):
 *   { action: "list_onboarding_queue" }
 *   { action: "review_onboarding", request_id, decision: "approve"|"reject", reason?, commission_terms? }
 *   { action: "set_commission_terms", company_id, commission_terms }
 *   { action: "revoke_recruiter", recruiter_id }
 *
 * Employer job-posting pilot (only when PHARMALINK_EMPLOYER_ENABLED=true, else 404; see employer.js):
 *   { action: "submit_employer_job", company_name, contact_name, contact_email, title, city, requirements[], employment_type?, workplace_type?, consent: true, terms_version }
 *        (any signed-in user; stored for ADMIN REVIEW only, never published directly)
 *   Admin: { action: "list_employer_job_queue" }  { action: "review_employer_job", item_id, decision: "approve"|"reject", reason? }
 *          { action: "close_employer_job", job_id }
 *
 * P1 has no payments: no action charges anyone, and nothing here grants a role except an admin approval.
 * Recruiter grants are pl_recruiters documents only: no Appwrite team, label or CRM access is created.
 */
import { createHash, randomBytes } from "node:crypto";
import { promises as dnsPromises } from "node:dns";
import { DB, HttpError, extractJwt, q, restDeps, uniqueId } from "./rx-access.js";
import {
  C, DEFAULT_COMMISSION_TERMS, EMPLOYMENT_TYPES, PROFESSIONAL_TYPES, WORKPLACE_TYPES,
  applicationDocPermissions, auditDocPermissions, canRecruiterMove, canWithdraw, companyDocPermissions, isAdmin,
  jobDocPermissions, normalizeCommissionTerms, POINT_ACTIONS, DAILY_POINTS_CAP, MUTUAL_CONFIRMATION_WINDOW_DAYS, pointsDocPermissions, confirmationDocPermissions, onboardingDocPermissions, profileDocPermissions, recruiterDocPermissions,
  heldDocPermissions, FINAL_STATUSES, savedSearchDocPermissions,
} from "./pl-access.js";
import { MAX_SAVED_SEARCHES, normalizeSavedSearch, p4Enabled } from "./p4.js";
import { isValidDomain, normalizeDomain, runOnboardingChecks } from "./onboarding-checks.js";
import {
  EMPLOYER_COMPANY_ID, EMPLOYER_KIND, EMPLOYER_TERMS, EMPLOYER_TERMS_VERSION, MAX_PENDING_PER_ACCOUNT, QUEUE_LIMIT,
  approvedJobDoc, approvedJobId, employerEnabled, validateEmployerJob,
} from "./employer.js";
import { claim, notificationsEnabled, restNotifier, statusMessages, suggestionMessages } from "./notify.js";
import {
  applicationFlags, checkLicence, fitSignals, jobFlags, licencePattern, onboardingFlags, p3Enabled, profileCompleteness, publicStanding, SLA_FIRST_UPDATE_DAYS, suggestionFits,
} from "./p3.js";

function json(res, status, body) {
  return res.json(body, status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-jwt",
  });
}
function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body);
  } catch {
    return null;
  }
}
const str = (v, max = 256) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strList = (v, maxItems, maxLen) => (Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : []);
const nowIso = () => new Date().toISOString();
const first = async (db, col, queries) => (await db.listDocuments(DB, col, [...queries, q.limit(1)])).documents?.[0] || null;

async function getOr404(db, col, id, what) {
  if (!id || typeof id !== "string") throw new HttpError(400, `${what} is required`);
  try {
    return await db.getDocument(DB, col, id);
  } catch (e) {
    if (e.status === 404 || e.code === 404) throw new HttpError(404, `${what} not found`);
    throw e;
  }
}
async function audit(db, actor, action, target_type, target_id, company_id = "", detail = {}) {
  await db.createDocument(
    DB, C.audit, uniqueId(),
    { actor_id: actor, action, target_type, target_id, company_id, detail: JSON.stringify(detail).slice(0, 4000), at: nowIso() },
    auditDocPermissions(),
  );
}
async function requireAdmin(deps, caller) {
  if (!(await isAdmin(caller, deps.teams))) throw new HttpError(403, "Admins only");
}
/** Active recruiter grant for an active company, derived from verified caller id only. */
async function requireRecruiter(db, uid, companyId) {
  if (!companyId) throw new HttpError(400, "company_id is required");
  const grant = await first(db, C.recruiters, [q.equal("user_id", uid), q.equal("company_id", companyId), q.equal("status", "active")]);
  if (!grant) throw new HttpError(403, "Not a recruiter for this company");
  let company;
  try {
    company = await db.getDocument(DB, C.companies, companyId);
  } catch {
    throw new HttpError(403, "Not a recruiter for this company");
  }
  if (company.status !== "active") throw new HttpError(403, "Company is not active");
  return { grant, company };
}
/** P3 features are OFF unless the function env sets PHARMALINK_P3_ENABLED=true (deps.p3). */
function requireP4(deps) {
  if (!deps.p4) throw new HttpError(404, "Not enabled");
}
function requireP3(deps) {
  if (!deps.p3) throw new HttpError(404, "Not enabled");
}
/** Bounds every payload field before serialising, so the stored JSON is always valid and under 4000 chars. */
export function boundPayload(payload) {
  const cap = (v) => (typeof v === "string" ? v.slice(0, 500) : Array.isArray(v) ? v.slice(0, 20).map(cap) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).slice(0, 20).map(([k, x]) => [k.slice(0, 40), cap(x)])) : v);
  const out = cap(payload);
  return JSON.stringify(out).length <= 4000 ? out : { truncated: true, keys: Object.keys(out || {}).slice(0, 20) };
}
async function addReviewItem(db, kind, subject_id, ref_id, payload, result = "") {
  return db.createDocument(DB, C.reviewItems, uniqueId(), { kind, subject_id, ref_id, payload: JSON.stringify(boundPayload(payload)), result, status: "pending", reviewed_by: "", created_at: nowIso() }, auditDocPermissions());
}
const DAY_MS = 864e5;
const applicationId = (jobId, uid) => `a${createHash("sha256").update(`${jobId}:${uid}`).digest("hex").slice(0, 35)}`;

// ---- onboarding ----
export async function submitOnboardingRequest(deps, caller, body) {
  const { db } = deps;
  const company_name = str(body.company_name, 160);
  const company_domain = normalizeDomain(str(body.company_domain, 253));
  if (company_name.length < 2 || !company_domain) throw new HttpError(400, "Company name and domain are required");
  if (!isValidDomain(company_domain)) throw new HttpError(400, "Invalid company domain");
  const contact_email = str(caller.email, 254); // verified account email, never the body
  if (!contact_email) throw new HttpError(400, "Your account needs an email address");
  if (caller.emailVerification === false) throw new HttpError(400, "Verify your email address first");
  const open = await first(db, C.onboarding, [q.equal("requester_id", caller.$id), q.equal("status", "pending")]);
  if (open) throw new HttpError(409, "You already have a pending request");
  const documents = strList(body.documents, 20, 64);
  const existingCompanies = (await db.listDocuments(DB, C.companies, [q.limit(500)])).documents || [];
  const pendingRequests = (await db.listDocuments(DB, C.onboarding, [q.equal("status", "pending"), q.limit(500)])).documents || [];
  const result = await runOnboardingChecks({ contact_email, company_domain, company_name, documents }, { resolveMx: deps.resolveMx, existingCompanies, pendingRequests });
  const notes = str(body.notes, 1000);
  // P3: flagged requests are held for an admin (they are already admin-reviewed); nothing is rejected or deleted.
  const flags = deps.p3 ? onboardingFlags({ company_domain, company_name, notes }, pendingRequests) : [];
  const doc = await db.createDocument(
    DB, C.onboarding, uniqueId(),
    { requester_id: caller.$id, contact_email, company_name, company_domain, documents, notes, status: "pending", checks: JSON.stringify(result.checks), checks_passed: result.all_passed, ...(flags.length ? { held: true, flag_reasons: flags } : {}) },
    onboardingDocPermissions(caller.$id),
  );
  await audit(db, caller.$id, "onboarding.submit", "onboarding_request", doc.$id, "", { checks_passed: result.all_passed });
  return { request_id: doc.$id, status: "pending", checks: result.checks };
}

export async function listOnboardingQueue(deps, caller) {
  await requireAdmin(deps, caller);
  const r = await deps.db.listDocuments(DB, C.onboarding, [q.equal("status", "pending"), q.orderAsc("$createdAt"), q.limit(100)]);
  return {
    requests: (r.documents || []).map((d) => ({
      id: d.$id, company_name: d.company_name, company_domain: d.company_domain, contact_email: d.contact_email,
      documents: d.documents || [], notes: d.notes || "", created_at: d.$createdAt || "", checks: JSON.parse(d.checks || "[]"), checks_passed: !!d.checks_passed, held: !!d.held, flag_reasons: d.flag_reasons || [],
    })),
  };
}

export async function reviewOnboarding(deps, caller, body) {
  await requireAdmin(deps, caller);
  const { db } = deps;
  const req = await getOr404(db, C.onboarding, body.request_id, "Request");
  if (req.status !== "pending") throw new HttpError(409, "Request already decided");
  if (req.requester_id === caller.$id) throw new HttpError(403, "Admins cannot approve their own request");
  const decision = body.decision;
  if (decision === "reject") {
    const reason = str(body.reason, 500);
    await db.updateDocument(DB, C.onboarding, req.$id, { status: "rejected", decided_by: caller.$id, decision_reason: reason });
    await audit(db, caller.$id, "onboarding.reject", "onboarding_request", req.$id, "", { reason });
    return { request_id: req.$id, status: "rejected" };
  }
  if (decision !== "approve") throw new HttpError(400, "decision must be approve or reject");
  const terms = normalizeCommissionTerms(body.commission_terms);
  if (!terms) throw new HttpError(400, "Invalid commission terms");
  let company = await first(db, C.companies, [q.equal("domain", req.company_domain)]);
  if (company && company.status !== "active") throw new HttpError(409, "A company with this domain exists and is not active");
  if (!company) {
    company = await db.createDocument(
      DB, C.companies, uniqueId(),
      { name: req.company_name, domain: req.company_domain, status: "active", commission_terms: JSON.stringify(terms), posting_paused: false, onboarding_request_id: req.$id, approved_by: caller.$id },
      companyDocPermissions(),
    );
  }
  const existing = await first(db, C.recruiters, [q.equal("user_id", req.requester_id), q.equal("company_id", company.$id)]);
  if (existing && existing.status === "revoked") throw new HttpError(409, "This recruiter was revoked; restore it explicitly");
  const grant = existing || (await db.createDocument(
    DB, C.recruiters, uniqueId(),
    { user_id: req.requester_id, company_id: company.$id, role: "recruiter", status: "active", granted_by: caller.$id },
    recruiterDocPermissions(req.requester_id),
  ));
  await db.updateDocument(DB, C.onboarding, req.$id, { status: "approved", decided_by: caller.$id, company_id: company.$id });
  await audit(db, caller.$id, "onboarding.approve", "onboarding_request", req.$id, company.$id, { recruiter_id: grant.$id, commission_terms: terms });
  return { request_id: req.$id, status: "approved", company_id: company.$id, recruiter_id: grant.$id };
}

export async function setCommissionTerms(deps, caller, body) {
  await requireAdmin(deps, caller);
  const company = await getOr404(deps.db, C.companies, body.company_id, "Company");
  const terms = normalizeCommissionTerms(body.commission_terms ?? DEFAULT_COMMISSION_TERMS);
  if (!terms) throw new HttpError(400, "Invalid commission terms");
  await deps.db.updateDocument(DB, C.companies, company.$id, { commission_terms: JSON.stringify(terms) });
  await audit(deps.db, caller.$id, "company.commission_terms", "company", company.$id, company.$id, terms);
  return { company_id: company.$id, commission_terms: terms };
}

export async function revokeRecruiter(deps, caller, body) {
  await requireAdmin(deps, caller);
  const g = await getOr404(deps.db, C.recruiters, body.recruiter_id, "Recruiter");
  await deps.db.updateDocument(DB, C.recruiters, g.$id, { status: "revoked" });
  await audit(deps.db, caller.$id, "recruiter.revoke", "recruiter", g.$id, g.company_id, {});
  return { recruiter_id: g.$id, status: "revoked" };
}

// ---- profiles ----
export async function upsertProfile(deps, caller, body) {
  const { db } = deps;
  const full_name = str(body.full_name, 120);
  if (full_name.length < 3) throw new HttpError(400, "Full name is required");
  const professional_type = PROFESSIONAL_TYPES.includes(body.professional_type) ? body.professional_type : "other";
  const years = Number.isInteger(body.years_experience) ? body.years_experience : 0;
  if (years < 0 || years > 70) throw new HttpError(400, "years_experience must be 0-70");
  const visibility = body.visibility === "private" ? "private" : "public";
  // verification_status is never taken from the body.
  const data = {
    full_name, headline: str(body.headline, 160), professional_type, summary: str(body.summary, 2000), city: str(body.city, 64), country: str(body.country, 64),
    years_experience: years, skills: strList(body.skills, 30, 48), open_to_work: body.open_to_work === true, visibility,
    // P2: candidate can opt out of application status messages (default on).
    status_alerts: body.status_alerts !== false,
    // P3: job suggestions can be turned off (default on). licence_status is never taken from the body.
    job_suggestions: body.job_suggestions !== false,
  };
  const existing = await first(db, C.profiles, [q.equal("user_id", caller.$id)]);
  const perms = profileDocPermissions(caller.$id, visibility);
  const doc = existing
    ? await db.updateDocument(DB, C.profiles, existing.$id, data, perms)
    : await db.createDocument(DB, C.profiles, uniqueId(), { ...data, user_id: caller.$id, verification_status: "unverified" }, perms);
  await audit(db, caller.$id, existing ? "profile.update" : "profile.create", "profile", doc.$id);
  if (deps.p3) await refreshFit(db, caller.$id, doc);
  return { profile_id: doc.$id };
}
/** P3: fit is recomputed on profile change for the candidate's open applications. Never changes a status. */
async function refreshFit(db, uid, profile) {
  const apps = (await db.listDocuments(DB, C.applications, [q.equal("applicant_id", uid), q.limit(100)])).documents || [];
  for (const a of apps) {
    if (FINAL_STATUSES.includes(a.status)) continue;
    const job = await db.getDocument(DB, C.jobs, a.job_id).catch(() => null);
    if (job) await db.updateDocument(DB, C.applications, a.$id, { fit: JSON.stringify(fitSignals(job, profile)) });
  }
}

// ---- jobs ----
export async function publishJob(deps, caller, body) {
  const { db } = deps;
  const company_id = str(body.company_id, 36);
  const { company } = await requireRecruiter(db, caller.$id, company_id);
  if (company.posting_paused) throw new HttpError(403, "Posting new jobs is paused for this company");
  const title = str(body.title, 200);
  const description = str(body.description, 20000);
  if (title.length < 3 || description.length < 20) throw new HttpError(400, "Title (3+) and description (20+) are required");
  const employment_type = EMPLOYMENT_TYPES.includes(body.employment_type) ? body.employment_type : "full_time";
  const workplace_type = WORKPLACE_TYPES.includes(body.workplace_type) ? body.workplace_type : "on_site";
  let closes_at = null;
  if (body.closes_at) {
    const t = new Date(String(body.closes_at));
    if (Number.isNaN(t.getTime()) || t.getTime() <= Date.now()) throw new HttpError(400, "closes_at must be in the future");
    closes_at = t.toISOString();
  }
  const minYears = Number.isInteger(body.min_years_experience) && body.min_years_experience >= 0 && body.min_years_experience <= 50 ? body.min_years_experience : null;
  let flags = [];
  if (deps.p3) {
    const since = new Date(Date.now() - 14 * DAY_MS).toISOString();
    const recent = (await db.listDocuments(DB, C.jobs, [q.equal("company_id", company_id), q.greaterThan("published_at", since), q.limit(200)])).documents || [];
    flags = jobFlags({ title, description, requirements: str(body.requirements, 5000) }, recent);
  }
  const held = flags.length > 0;
  const doc = await db.createDocument(
    DB, C.jobs, uniqueId(),
    {
      company_id, company_name: company.name, posted_by: caller.$id, title, description, requirements: str(body.requirements, 5000),
      employment_type, workplace_type, city: str(body.city, 64), country: str(body.country, 64), skills: strList(body.skills, 30, 48),
      status: "published", published_at: nowIso(), closes_at,
      ...(minYears !== null ? { min_years_experience: minYears } : {}),
      ...(held ? { held: true, flag_reasons: flags } : {}),
    },
    held ? heldDocPermissions() : jobDocPermissions(),
  );
  await audit(db, caller.$id, "job.publish", "job", doc.$id, company_id, held ? { held: true, flags } : {});
  if (held) await addReviewItem(db, "flag", caller.$id, doc.$id, { target: "job", flags });
  const suggested = deps.p3 && !held ? await suggestJob(deps, doc) : 0;
  return { job_id: doc.$id, held, ...(deps.p3 ? { suggested } : {}) };
}
/** P3: suggest a new job to open-to-work candidates who fit. At most one suggestion per candidate per day. */
async function suggestJob({ db, notify, notifier }, job) {
  if (!notify || !notifier) return 0;
  let n = 0;
  try {
    const profiles = (await db.listDocuments(DB, C.profiles, [q.equal("open_to_work", true), q.limit(500)])).documents || [];
    const day = nowIso().slice(0, 10);
    for (const p of profiles) {
      if (p.user_id === job.posted_by || !suggestionFits(job, p)) continue;
      const m = suggestionMessages(p.user_id, day);
      if (!(await claim(db, DB, C.notifications, m.key, { kind: "suggestion", ref_id: job.$id, detail: day }))) continue;
      await notifier.push(m.push);
      await notifier.email(m.email);
      n++;
    }
  } catch {
    // Suggestions never fail a publish.
  }
  return n;
}
async function setJobStatus({ db }, caller, body, to) {
  const job = await getOr404(db, C.jobs, str(body.job_id, 36), "Job");
  await requireRecruiter(db, caller.$id, job.company_id);
  if (job.held) throw new HttpError(409, "This job is held for admin review");
  if (job.status === to) throw new HttpError(409, `Job already ${to}`);
  const patch = { status: to };
  if (to === "closed" && job.status !== "published") throw new HttpError(409, `Not allowed: ${job.status} -> closed`);
  if (to === "published") {
    // P2: an expired (or closed) job can be reopened; a past closing date must be replaced by a future one.
    const next = body.closes_at ? new Date(body.closes_at) : null;
    if (next && (Number.isNaN(next.getTime()) || next.getTime() <= Date.now())) throw new HttpError(400, "closes_at must be in the future");
    if (!next && job.closes_at && Date.parse(job.closes_at) <= Date.now()) throw new HttpError(400, "closes_at is in the past; send a new closes_at to reopen");
    if (next) patch.closes_at = next.toISOString();
  }
  await db.updateDocument(DB, C.jobs, job.$id, patch);
  await audit(db, caller.$id, to === "closed" ? "job.close" : "job.reopen", "job", job.$id, job.company_id);
  return { job_id: job.$id, status: to };
}
export const closeJob = (d, c, b) => setJobStatus(d, c, b, "closed");
export const reopenJob = (d, c, b) => setJobStatus(d, c, b, "published");

// ---- applications ----
export async function apply(deps, caller, body) {
  const { db } = deps;
  const job = await getOr404(db, C.jobs, str(body.job_id, 36), "Job");
  if (job.held || job.status !== "published" || (job.closes_at && new Date(job.closes_at).getTime() <= Date.now())) throw new HttpError(409, "This job is not accepting applications");
  // Employer-pilot jobs have no recruiter who could read applications; applying is not part of the pilot.
  if (job.company_id === EMPLOYER_COMPANY_ID) throw new HttpError(409, "This job is not accepting applications");
  const profile = await first(db, C.profiles, [q.equal("user_id", caller.$id)]);
  if (!profile) throw new HttpError(400, "Create your profile first");
  const id = applicationId(job.$id, caller.$id);
  const cover_note = str(body.cover_note, 5000);
  const referred = str(body.referred_by, 36);
  const p3 = {};
  if (deps.p3) {
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const todays = (await db.listDocuments(DB, C.applications, [q.equal("applicant_id", caller.$id), q.greaterThan("applied_at", since), q.limit(100)])).documents || [];
    const flags = applicationFlags({ cover_note }, todays.length);
    Object.assign(p3, { fit: JSON.stringify(fitSignals(job, profile)), ...(flags.length ? { held: true, flag_reasons: flags } : {}), ...(referred && referred !== caller.$id ? { referred_by: referred } : {}) });
  }
  let doc;
  try {
    doc = await db.createDocument(
      DB, C.applications, id,
      {
        job_id: job.$id, company_id: job.company_id, applicant_id: caller.$id, profile_id: profile.$id, cover_note, applied_at: nowIso(), ...p3,
        status: "submitted", reviewed_by: "", hired_at: null, hire_confirmed_by_candidate: false, hire_confirmed_at: null, commission_terms_ref: "",
      },
      applicationDocPermissions(caller.$id),
    );
  } catch (e) {
    if (e.status === 409 || e.code === 409) throw new HttpError(409, "You already applied to this job");
    throw e;
  }
  await audit(db, caller.$id, "application.submit", "application", doc.$id, job.company_id, p3.held ? { held: true, flags: p3.flag_reasons } : {});
  if (p3.held) await addReviewItem(db, "flag", caller.$id, doc.$id, { target: "application", flags: p3.flag_reasons });
  return { application_id: doc.$id, status: "submitted", ...(deps.p3 ? { fit: JSON.parse(p3.fit), held: !!p3.held } : {}) };
}
export async function withdraw({ db }, caller, body) {
  const a = await getOr404(db, C.applications, str(body.application_id, 36), "Application");
  if (a.applicant_id !== caller.$id) throw new HttpError(404, "Application not found");
  if (!canWithdraw(a.status)) throw new HttpError(409, `Cannot withdraw a ${a.status} application`);
  await db.updateDocument(DB, C.applications, a.$id, { status: "withdrawn" });
  await audit(db, caller.$id, "application.withdraw", "application", a.$id, a.company_id);
  return { application_id: a.$id, status: "withdrawn" };
}
export async function listApplications({ db }, caller, body) {
  const job = await getOr404(db, C.jobs, str(body.job_id, 36), "Job");
  await requireRecruiter(db, caller.$id, job.company_id);
  // Order is by application time only. Never by fit or points; nothing is filtered by fit.
  const r = await db.listDocuments(DB, C.applications, [q.equal("job_id", job.$id), q.equal("company_id", job.company_id), q.orderAsc("applied_at"), q.limit(100)]);
  return {
    applications: (r.documents || []).filter((a) => !a.held).map((a) => ({
      id: a.$id, profile_id: a.profile_id, status: a.status, cover_note: a.cover_note || "", hired_at: a.hired_at || null, hire_confirmed_by_candidate: !!a.hire_confirmed_by_candidate,
      ...(a.fit ? { fit: JSON.parse(a.fit) } : {}),
    })),
  };
}
/** P3: the candidate sees the same fit object the recruiter sees. */
export async function myApplications(deps, caller) {
  requireP3(deps);
  const r = await deps.db.listDocuments(DB, C.applications, [q.equal("applicant_id", caller.$id), q.orderAsc("applied_at"), q.limit(100)]);
  return { applications: (r.documents || []).map((a) => ({ id: a.$id, job_id: a.job_id, status: a.status, held: !!a.held, ...(a.fit ? { fit: JSON.parse(a.fit) } : {}) })) };
}
export async function setApplicationStatus(deps, caller, body) {
  const { db } = deps;
  const a = await getOr404(db, C.applications, str(body.application_id, 36), "Application");
  await requireRecruiter(db, caller.$id, a.company_id);
  const to = str(body.to, 20);
  if (!canRecruiterMove(a.status, to)) throw new HttpError(409, `Not allowed: ${a.status} -> ${to}`);
  // `hired` records a date only: it never changes any role, grant or charge.
  await db.updateDocument(DB, C.applications, a.$id, { status: to, reviewed_by: caller.$id, ...(to === "hired" ? { hired_at: nowIso() } : {}), ...(deps.p4 ? { status_changed_at: nowIso() } : {}) });
  await audit(db, caller.$id, `application.${to}`, "application", a.$id, a.company_id, { from: a.status });
  // P3: timely first update (within the placeholder SLA) earns the recruiter a PENDING entry; an admin accepts it.
  if (deps.p3 && a.status === "submitted" && a.applied_at && Date.now() - Date.parse(a.applied_at) <= SLA_FIRST_UPDATE_DAYS * DAY_MS) {
    await addPoints(db, caller.$id, "company_sla_status_updates", a.$id, "Timely first status update on an application (pending admin review)");
  }
  // Only the status is used: body.message / body.note / any other recruiter text is ignored on purpose.
  const notified = await notifyStatus(deps, a, to);
  return { application_id: a.$id, status: to, notified };
}
/** One fixed EN/AR push + email per status change. Never fails the status change itself. */
async function notifyStatus({ db, notifier, notify }, application, to) {
  if (!notify || !notifier) return "disabled";
  try {
    const profile = await first(db, C.profiles, [q.equal("user_id", application.applicant_id)]);
    if (profile && profile.status_alerts === false) return "opted_out";
    const m = statusMessages(application.$id, to, application.applicant_id);
    if (!m) return "no_template";
    if (!(await claim(db, DB, C.notifications, m.key, { kind: "status", ref_id: application.$id, detail: to }))) return "duplicate";
    await notifier.push(m.push);
    await notifier.email(m.email);
    return "sent";
  } catch (err) {
    return "failed";
  }
}
/** Candidate confirms the hire. P1 stores a snapshot reference of the company's terms only; no invoice, no charge. */
export async function confirmHire(deps, caller, body) {
  const { db } = deps;
  const a = await getOr404(db, C.applications, str(body.application_id, 36), "Application");
  if (a.applicant_id !== caller.$id) throw new HttpError(404, "Application not found");
  if (a.status !== "hired") throw new HttpError(409, "Only a hired application can be confirmed");
  if (a.hire_confirmed_by_candidate) throw new HttpError(409, "Already confirmed");
  const company = await getOr404(db, C.companies, a.company_id, "Company");
  const at = nowIso();
  const ref = JSON.stringify({ company_id: company.$id, terms: JSON.parse(company.commission_terms || JSON.stringify(DEFAULT_COMMISSION_TERMS)), at });
  await db.updateDocument(DB, C.applications, a.$id, { hire_confirmed_by_candidate: true, hire_confirmed_at: at, commission_terms_ref: ref });
  await audit(db, caller.$id, "application.hire_confirmed", "application", a.$id, a.company_id);
  // P3: a referral that led to a candidate-confirmed hire. The hire confirmation is what grants it.
  if (deps.p3 && a.referred_by && a.referred_by !== a.applicant_id) {
    const e = await addPoints(db, a.referred_by, "referral_hire_confirmed", a.$id, "Your referral led to a hire the candidate confirmed");
    if (e) await db.updateDocument(DB, C.points, e.$id, { status: "granted", granted_by: "hire_confirmation" });
  }
  return { application_id: a.$id, hire_confirmed_by_candidate: true };
}

// ---- contribution points (P1 data model) ----
const dayStart = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z").toISOString();
/** Writes a PENDING ledger entry, enforcing the daily cap. Never negative; never derived from body payment fields. */
async function addPoints(db, uid, action, ref_id, reason) {
  const pts = POINT_ACTIONS[action];
  if (!pts) throw new HttpError(400, "Not a point-earning action");
  const dup = await first(db, C.points, [q.equal("user_id", uid), q.equal("action", action), q.equal("ref_id", ref_id), q.equal("status", ["pending", "granted"])]);
  if (dup) return null;
  const today = (await db.listDocuments(DB, C.points, [q.equal("user_id", uid), q.greaterThan("created_at", dayStart()), q.limit(500)])).documents || [];
  const used = today.filter((d) => d.status !== "reversed").reduce((n, d) => n + d.points, 0);
  const points = Math.min(pts, Math.max(0, DAILY_POINTS_CAP - used));
  if (points <= 0) return null;
  return db.createDocument(DB, C.points, uniqueId(), { user_id: uid, action, ref_id, points, status: "pending", reason, granted_by: "", created_at: nowIso() }, pointsDocPermissions(uid));
}
export async function confirmExperience({ db }, caller, body) {
  const subject_id = str(body.subject_user_id, 36);
  if (!subject_id) throw new HttpError(400, "subject_user_id is required");
  if (subject_id === caller.$id) throw new HttpError(403, "You cannot confirm your own experience");
  const since = new Date(Date.now() - MUTUAL_CONFIRMATION_WINDOW_DAYS * 864e5).toISOString();
  const reverse = (await db.listDocuments(DB, C.confirmations, [q.equal("confirmer_id", subject_id), q.equal("subject_id", caller.$id), q.greaterThan("created_at", since), q.limit(1)])).documents || [];
  const doc = await db.createDocument(
    DB, C.confirmations, uniqueId(),
    { confirmer_id: caller.$id, subject_id, company_name: str(body.company_name, 160), role_title: str(body.role_title, 120), period: str(body.period, 64), status: "pending", mutual: reverse.length > 0, reviewed_by: "", created_at: nowIso() },
    confirmationDocPermissions(caller.$id, subject_id),
  );
  await audit(db, caller.$id, "experience.confirm", "experience_confirmation", doc.$id, "", { mutual: reverse.length > 0 });
  return { confirmation_id: doc.$id, status: "pending" };
}
/** Admin accepts/rejects a confirmation. Points are pending then granted only on accept; mutual pairs earn nothing. */
export async function reviewExperienceConfirmation(deps, caller, body) {
  await requireAdmin(deps, caller);
  const { db } = deps;
  const c = await getOr404(db, C.confirmations, str(body.confirmation_id, 36), "Confirmation");
  if (c.status !== "pending") throw new HttpError(409, "Already reviewed");
  const accept = body.decision === "accept";
  await db.updateDocument(DB, C.confirmations, c.$id, { status: accept ? "accepted" : "rejected", reviewed_by: caller.$id });
  let entry = null;
  if (accept && !c.mutual && c.confirmer_id !== c.subject_id) {
    entry = await addPoints(db, c.confirmer_id, "experience_confirmation_accepted", c.$id, "Your experience confirmation was accepted by an admin");
    if (entry) await db.updateDocument(DB, C.points, entry.$id, { status: "granted", granted_by: caller.$id });
  }
  await audit(db, caller.$id, accept ? "experience.accept" : "experience.reject", "experience_confirmation", c.$id, "", { points_entry: entry?.$id || null });
  return { confirmation_id: c.$id, status: accept ? "accepted" : "rejected", points_entry_id: entry?.$id || null };
}
export async function reversePoints(deps, caller, body) {
  await requireAdmin(deps, caller);
  const e = await getOr404(deps.db, C.points, str(body.entry_id, 36), "Entry");
  if (e.status === "reversed") throw new HttpError(409, "Already reversed");
  const reason = str(body.reason, 500);
  await deps.db.updateDocument(DB, C.points, e.$id, { status: "reversed", reason: `${e.reason} | reversed: ${reason}` });
  await audit(deps.db, caller.$id, "points.reverse", "points_entry", e.$id, "", { reason });
  return { entry_id: e.$id, status: "reversed" };
}
export async function myPointsLedger({ db }, caller) {
  const r = await db.listDocuments(DB, C.points, [q.equal("user_id", caller.$id), q.orderDesc("created_at"), q.limit(200)]);
  return { entries: (r.documents || []).map((d) => ({ id: d.$id, action: d.action, points: d.points, status: d.status, reason: d.reason, created_at: d.created_at })) };
}

// ---- P3: licence + profile checks ----
export async function submitLicence(deps, caller, body) {
  requireP3(deps);
  const { db } = deps;
  const profile = await first(db, C.profiles, [q.equal("user_id", caller.$id)]);
  if (!profile) throw new HttpError(400, "Create your profile first");
  const number = str(body.licence_number, 32);
  const fileId = str(body.file_id, 36);
  const file = fileId && deps.storage ? await deps.storage.getFile(process.env.PHARMALINK_LICENCE_BUCKET || "pl_licences", fileId).catch(() => null) : null;
  const { result, checks } = checkLicence({ number, file }, licencePattern());
  await db.updateDocument(DB, C.profiles, profile.$id, { licence_status: "submitted" });
  const item = await addReviewItem(db, "licence", caller.$id, profile.$id, { licence_number: number, file_id: file ? fileId : "", checks }, result);
  await audit(db, caller.$id, "licence.submit", "profile", profile.$id, "", { result });
  return { review_item_id: item.$id, result, checks, licence_status: "submitted" };
}
export async function profileCheck(deps, caller) {
  requireP3(deps);
  const profile = await first(deps.db, C.profiles, [q.equal("user_id", caller.$id)]);
  if (!profile) throw new HttpError(404, "Profile not found");
  return profileCompleteness(profile);
}
// ---- P3: earning actions that need an admin ----
export async function addStrength(deps, caller, body) {
  requireP3(deps);
  const text = str(body.text, 300);
  const evidence = str(body.evidence_url, 500);
  if (text.length < 3) throw new HttpError(400, "Describe the strength");
  let url;
  try {
    url = new URL(evidence);
  } catch {
    throw new HttpError(400, "evidence_url must be an https link");
  }
  if (url.protocol !== "https:") throw new HttpError(400, "evidence_url must be an https link");
  const item = await addReviewItem(deps.db, "strength", caller.$id, caller.$id, { text, evidence_url: url.toString() });
  const entry = await addPoints(deps.db, caller.$id, "evidence_backed_strength", item.$id, "Evidence-backed strength (pending admin review)");
  await audit(deps.db, caller.$id, "strength.submit", "review_item", item.$id, "", { points_entry: entry?.$id || null });
  return { review_item_id: item.$id, points_entry_id: entry?.$id || null, status: "pending" };
}
export async function employerConfirmEmployment(deps, caller, body) {
  requireP3(deps);
  const { db } = deps;
  const company_id = str(body.company_id, 36);
  const { company } = await requireRecruiter(db, caller.$id, company_id);
  const subject_id = str(body.subject_user_id, 36);
  if (!subject_id) throw new HttpError(400, "subject_user_id is required");
  if (subject_id === caller.$id) throw new HttpError(403, "You cannot confirm your own employment");
  const since = new Date(Date.now() - MUTUAL_CONFIRMATION_WINDOW_DAYS * DAY_MS).toISOString();
  const reverse = (await db.listDocuments(DB, C.confirmations, [q.equal("confirmer_id", subject_id), q.equal("subject_id", caller.$id), q.greaterThan("created_at", since), q.limit(1)])).documents || [];
  const mutual = reverse.length > 0;
  const doc = await db.createDocument(
    DB, C.confirmations, uniqueId(),
    { confirmer_id: caller.$id, subject_id, company_name: company.name, role_title: str(body.role_title, 120), period: str(body.period, 64), status: "pending", mutual, by_employer: true, reviewed_by: "", created_at: nowIso() },
    confirmationDocPermissions(caller.$id, subject_id),
  );
  const entry = mutual ? null : await addPoints(db, subject_id, "employer_confirmed_past_employment", doc.$id, `${company.name} confirmed your past employment (pending admin review)`);
  await audit(db, caller.$id, "employment.confirm", "experience_confirmation", doc.$id, company_id, { mutual, points_entry: entry?.$id || null });
  return { confirmation_id: doc.$id, mutual, points_entry_id: entry?.$id || null };
}
/** Admin decides a pending entry: accept -> granted, reject -> reversed. Audited. */
export async function reviewPointsEntry(deps, caller, body) {
  requireP3(deps);
  await requireAdmin(deps, caller);
  const e = await getOr404(deps.db, C.points, str(body.entry_id, 36), "Entry");
  if (e.status !== "pending") throw new HttpError(409, "Only pending entries can be reviewed");
  if (e.user_id === caller.$id) throw new HttpError(403, "Admins cannot review their own entries");
  const to = body.decision === "accept" ? "granted" : "reversed";
  await deps.db.updateDocument(DB, C.points, e.$id, { status: to, granted_by: caller.$id, ...(to === "reversed" ? { reason: `${e.reason} | not accepted: ${str(body.reason, 300)}`.slice(0, 300) } : {}) });
  await audit(deps.db, caller.$id, `points.${to === "granted" ? "accept" : "reject"}`, "points_entry", e.$id, "", { reason: str(body.reason, 300) });
  return { entry_id: e.$id, status: to };
}
export async function disputePointsEntry(deps, caller, body) {
  requireP3(deps);
  const e = await getOr404(deps.db, C.points, str(body.entry_id, 36), "Entry");
  if (e.user_id !== caller.$id) throw new HttpError(404, "Entry not found");
  const reason = str(body.reason, 1000);
  if (reason.length < 3) throw new HttpError(400, "Tell the admin what is wrong");
  const item = await addReviewItem(deps.db, "dispute", caller.$id, e.$id, { reason, entry_status: e.status });
  await audit(deps.db, caller.$id, "points.dispute", "points_entry", e.$id, "", { review_item: item.$id });
  return { review_item_id: item.$id, status: "pending" };
}
export async function publicBadges(deps, caller, body) {
  requireP3(deps);
  const uid = str(body.user_id, 36);
  if (!uid) throw new HttpError(400, "user_id is required");
  const r = await deps.db.listDocuments(DB, C.points, [q.equal("user_id", uid), q.equal("status", "granted"), q.limit(500)]);
  return { user_id: uid, ...publicStanding(r.documents || []) };
}
// ---- P3: admin review queue (licences, strengths, disputes, spam/duplicate flags). Never deletes. ----
export async function listReviewQueue(deps, caller, body) {
  requireP3(deps);
  await requireAdmin(deps, caller);
  const P3_KINDS = ["licence", "strength", "dispute", "flag", "sla"];
  // Without a kind filter, query the P3 kinds explicitly so employer submissions can never fill the page.
  const kind = P3_KINDS.includes(body.kind) ? [q.equal("kind", body.kind)] : [q.equal("kind", P3_KINDS)];
  const r = await deps.db.listDocuments(DB, C.reviewItems, [q.equal("status", "pending"), ...kind, q.orderAsc("created_at"), q.limit(100)]);
  // Employer submissions carry contact details and have their own queue (list_employer_job_queue).
  return { items: (r.documents || []).filter((d) => d.kind !== EMPLOYER_KIND).map((d) => ({ id: d.$id, kind: d.kind, subject_id: d.subject_id, ref_id: d.ref_id, result: d.result || "", payload: JSON.parse(d.payload || "{}"), created_at: d.created_at })) };
}
export async function reviewQueueItem(deps, caller, body) {
  requireP3(deps);
  await requireAdmin(deps, caller);
  const { db } = deps;
  const item = await getOr404(db, C.reviewItems, str(body.item_id, 36), "Item");
  if (item.kind === EMPLOYER_KIND) throw new HttpError(409, "Use review_employer_job for employer submissions");
  if (item.status !== "pending") throw new HttpError(409, "Already reviewed");
  if (item.subject_id === caller.$id) throw new HttpError(403, "Admins cannot review their own items");
  const accept = body.decision === "accept";
  const payload = JSON.parse(item.payload || "{}");
  const out = {};
  if (item.kind === "licence" && accept) {
    const profile = await db.getDocument(DB, C.profiles, item.ref_id);
    await db.updateDocument(DB, C.profiles, profile.$id, { licence_status: "confirmed_by_admin" });
    if (profileCompleteness({ ...profile, licence_status: "confirmed_by_admin" }).complete) {
      const e = await addPoints(db, item.subject_id, "verified_profile_completed", profile.$id, "Your complete profile and licence were confirmed by an admin");
      if (e) await db.updateDocument(DB, C.points, e.$id, { status: "granted", granted_by: caller.$id });
      out.points_entry_id = e?.$id || null;
    }
  } else if (item.kind === "licence") {
    // Rejected by an admin: recorded on the profile; the candidate can submit again.
    await db.updateDocument(DB, C.profiles, item.ref_id, { licence_status: "rejected" });
  } else if (item.kind === "strength") {
    const e = await first(db, C.points, [q.equal("ref_id", item.$id), q.equal("status", "pending")]);
    if (e) await db.updateDocument(DB, C.points, e.$id, { status: accept ? "granted" : "reversed", granted_by: caller.$id });
  } else if (item.kind === "dispute" && accept) {
    const e = await db.getDocument(DB, C.points, item.ref_id).catch(() => null);
    if (e && e.status !== "reversed") await db.updateDocument(DB, C.points, e.$id, { status: "reversed", reason: `${e.reason} | reversed after dispute` });
  } else if (item.kind === "flag" && accept) {
    // Release: the item becomes visible again. Keeping it held (reject) leaves it as is. Nothing is deleted.
    if (payload.target === "job") await db.updateDocument(DB, C.jobs, item.ref_id, { held: false }, jobDocPermissions());
    if (payload.target === "application") await db.updateDocument(DB, C.applications, item.ref_id, { held: false });
  }
  await db.updateDocument(DB, C.reviewItems, item.$id, { status: accept ? "accepted" : "rejected", reviewed_by: caller.$id });
  await audit(db, caller.$id, `review.${item.kind}.${accept ? "accept" : "reject"}`, "review_item", item.$id, "", out);
  return { item_id: item.$id, status: accept ? "accepted" : "rejected", ...out };
}

// ---- employer job-posting pilot (PHARMALINK_EMPLOYER_ENABLED). No payment, no invoice, no applications. ----
function requireEmployer(deps) {
  if (!deps.employer) throw new HttpError(404, "Not enabled");
}
/** Signed-in employer submits a job. Stored for admin review only (admin-readable pl_review_items). */
export async function submitEmployerJob(deps, caller, body) {
  requireEmployer(deps);
  const { db } = deps;
  const v = validateEmployerJob(body);
  if (!v.ok) throw new HttpError(400, `Check these fields: ${Object.keys(v.errors).join(", ")}`);
  const open = await db.listDocuments(DB, C.reviewItems, [q.equal("kind", EMPLOYER_KIND), q.equal("subject_id", caller.$id), q.equal("status", "pending"), q.limit(MAX_PENDING_PER_ACCOUNT + 1)]);
  if ((open.documents || []).length >= MAX_PENDING_PER_ACCOUNT) throw new HttpError(429, `At most ${MAX_PENDING_PER_ACCOUNT} job posts can wait for review at once`);
  // A concrete id (not "unique()") so ref_id can point at the submission itself.
  const id = `ej${randomBytes(9).toString("hex")}`;
  const submitted_at = nowIso();
  const payload = {
    ...v.value,
    account_email: str(caller.email, 254),
    consent_version: EMPLOYER_TERMS_VERSION,
    consented_at: submitted_at,
    terms: { ...EMPLOYER_TERMS },
  };
  // pl_review_items.payload is 4000 chars: refuse instead of letting boundPayload truncate it into an empty card.
  if (JSON.stringify(payload).length > 4000) throw new HttpError(400, "Check these fields: requirements (too long)");
  // ref_id is required by the schema; before approval it points at the submission itself.
  const doc = await db.createDocument(
    DB, C.reviewItems, id,
    { kind: EMPLOYER_KIND, subject_id: caller.$id, ref_id: id, payload: JSON.stringify(boundPayload(payload)), result: "", status: "pending", reviewed_by: "", created_at: submitted_at },
    auditDocPermissions(),
  );
  await audit(db, caller.$id, "employer_job.submit", "review_item", doc.$id, "", { title: v.value.title });
  return { submission_id: doc.$id, status: "pending" };
}
function parsePayload(raw) {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
}
function employerView(d) {
  const p = parsePayload(d.payload);
  return {
    id: d.$id, created_at: d.created_at, company_name: p.company_name || "", contact_name: p.contact_name || "", contact_email: p.contact_email || "",
    account_email: p.account_email || "", title: p.title || "", city: p.city || "", requirements: Array.isArray(p.requirements) ? p.requirements : [],
    employment_type: p.employment_type || "", workplace_type: p.workplace_type || "", consent_version: p.consent_version || "",
  };
}
export async function listEmployerJobQueue(deps, caller) {
  requireEmployer(deps);
  await requireAdmin(deps, caller);
  const r = await deps.db.listDocuments(DB, C.reviewItems, [q.equal("status", "pending"), q.equal("kind", EMPLOYER_KIND), q.orderAsc("created_at"), q.limit(QUEUE_LIMIT)]);
  return { items: (r.documents || []).filter((d) => d.kind === EMPLOYER_KIND).map(employerView), limit: QUEUE_LIMIT };
}
/** Per-item decision only (one item_id per call, no bulk). Approve publishes public fields only. */
export async function reviewEmployerJob(deps, caller, body) {
  requireEmployer(deps);
  await requireAdmin(deps, caller);
  const { db } = deps;
  if (Array.isArray(body.item_id) || Array.isArray(body.item_ids)) throw new HttpError(400, "One item at a time");
  const item = await getOr404(db, C.reviewItems, str(body.item_id, 36), "Submission");
  if (item.kind !== EMPLOYER_KIND) throw new HttpError(404, "Submission not found");
  if (item.status !== "pending") throw new HttpError(409, "Already reviewed");
  if (item.subject_id === caller.$id) throw new HttpError(403, "Admins cannot review their own submissions");
  if (body.decision === "reject") {
    await db.updateDocument(DB, C.reviewItems, item.$id, { status: "rejected", reviewed_by: caller.$id });
    await audit(db, caller.$id, "employer_job.reject", "review_item", item.$id, "", { reason: str(body.reason, 500) });
    return { item_id: item.$id, status: "rejected" };
  }
  if (body.decision !== "approve") throw new HttpError(400, "decision must be approve or reject");
  // Re-validate the stored payload so an approval can never publish something the form would refuse.
  const stored = parsePayload(item.payload);
  const v = validateEmployerJob({ ...stored, consent: true, terms_version: EMPLOYER_TERMS_VERSION });
  if (!v.ok) throw new HttpError(409, "Stored submission is incomplete; reject it instead");
  // Job id is derived from the submission id so two concurrent approves cannot create two documents.
  const jobId = approvedJobId(item.$id);
  let job;
  try {
    job = await db.createDocument(DB, C.jobs, jobId, approvedJobDoc(v.value, { submitterId: item.subject_id, nowMs: Date.now() }), jobDocPermissions());
  } catch (err) {
    if (err.status !== 409 && err.code !== 409) throw err;
    job = await db.getDocument(DB, C.jobs, jobId).catch(() => null);
    if (!job || job.company_id !== EMPLOYER_COMPANY_ID) throw new HttpError(409, "Already reviewed");
  }
  // If the other admin already marked the item accepted, this update is a no-op overwrite of the same status.
  await db.updateDocument(DB, C.reviewItems, item.$id, { status: "accepted", reviewed_by: caller.$id, result: String(job.$id).slice(0, 20) });
  await audit(db, caller.$id, "employer_job.approve", "job", job.$id, EMPLOYER_COMPANY_ID, { item_id: item.$id });
  return { item_id: item.$id, status: "approved", job_id: job.$id };
}
/** Admin takes an approved employer job off /jobs (status closed). Nothing is deleted. */
export async function closeEmployerJob(deps, caller, body) {
  requireEmployer(deps);
  await requireAdmin(deps, caller);
  const job = await getOr404(deps.db, C.jobs, str(body.job_id, 36), "Job");
  if (job.company_id !== EMPLOYER_COMPANY_ID) throw new HttpError(404, "Job not found");
  if (job.status !== "published") throw new HttpError(409, `Job already ${job.status}`);
  await deps.db.updateDocument(DB, C.jobs, job.$id, { status: "closed" });
  await audit(deps.db, caller.$id, "employer_job.close", "job", job.$id, EMPLOYER_COMPANY_ID);
  return { job_id: job.$id, status: "closed" };
}

const ACTIONS = {
  submit_onboarding_request: submitOnboardingRequest,
  list_onboarding_queue: listOnboardingQueue,
  review_onboarding: reviewOnboarding,
  set_commission_terms: setCommissionTerms,
  revoke_recruiter: revokeRecruiter,
  upsert_profile: upsertProfile,
  publish_job: publishJob,
  close_job: closeJob,
  reopen_job: reopenJob,
  apply,
  withdraw,
  list_applications: listApplications,
  set_application_status: setApplicationStatus,
  confirm_hire: confirmHire,
  confirm_experience: confirmExperience,
  review_experience_confirmation: reviewExperienceConfirmation,
  reverse_points: reversePoints,
  my_points_ledger: myPointsLedger,
  // P3 (all return 404 unless PHARMALINK_P3_ENABLED=true)
  my_applications: myApplications,
  submit_licence: submitLicence,
  profile_check: profileCheck,
  add_strength: addStrength,
  employer_confirm_employment: employerConfirmEmployment,
  review_points_entry: reviewPointsEntry,
  dispute_points_entry: disputePointsEntry,
  public_badges: publicBadges,
  list_review_queue: listReviewQueue,
  review_queue_item: reviewQueueItem,
  // P4 (all return 404 unless PHARMALINK_P4_ENABLED=true)
  save_search: saveSearch,
  list_saved_searches: listSavedSearches,
  set_saved_search_alerts: setSavedSearchAlerts,
  delete_saved_search: deleteSavedSearch,
  submit_employer_job: submitEmployerJob,
  list_employer_job_queue: listEmployerJobQueue,
  review_employer_job: reviewEmployerJob,
  close_employer_job: closeEmployerJob,
};
// ---- P4: saved searches (owner-only; public job filters only; no ranking) ----
const savedView = (d) => ({ id: d.$id, name: d.name, keywords: d.keywords || [], city: d.city || "", employment_type: d.employment_type || "", workplace_type: d.workplace_type || "", alerts: !!d.alerts, created_at: d.created_at });
async function ownSaved(db, caller, body) {
  const d = await getOr404(db, C.savedSearches, str(body.search_id, 36), "Saved search");
  if (d.user_id !== caller.$id || d.status !== "active") throw new HttpError(404, "Saved search not found");
  return d;
}
export async function saveSearch(deps, caller, body) {
  requireP4(deps);
  const f = normalizeSavedSearch(body);
  if (!f) throw new HttpError(400, "Add at least one filter");
  const mine = await deps.db.listDocuments(DB, C.savedSearches, [q.equal("user_id", caller.$id), q.equal("status", "active"), q.limit(MAX_SAVED_SEARCHES + 1)]);
  if ((mine.documents || []).length >= MAX_SAVED_SEARCHES) throw new HttpError(409, `At most ${MAX_SAVED_SEARCHES} saved searches`);
  const d = await deps.db.createDocument(DB, C.savedSearches, uniqueId(), { user_id: caller.$id, ...f, status: "active", created_at: nowIso() }, savedSearchDocPermissions(caller.$id));
  return { search: savedView(d) };
}
export async function listSavedSearches(deps, caller) {
  requireP4(deps);
  const r = await deps.db.listDocuments(DB, C.savedSearches, [q.equal("user_id", caller.$id), q.equal("status", "active"), q.orderAsc("created_at"), q.limit(MAX_SAVED_SEARCHES)]);
  return { searches: (r.documents || []).map(savedView) };
}
export async function setSavedSearchAlerts(deps, caller, body) {
  requireP4(deps);
  const d = await ownSaved(deps.db, caller, body);
  await deps.db.updateDocument(DB, C.savedSearches, d.$id, { alerts: body.alerts === true });
  return { search_id: d.$id, alerts: body.alerts === true };
}
/** Soft delete: status "deleted" + alerts off. Nothing is hard-deleted. */
export async function deleteSavedSearch(deps, caller, body) {
  requireP4(deps);
  const d = await ownSaved(deps.db, caller, body);
  await deps.db.updateDocument(DB, C.savedSearches, d.$id, { status: "deleted", alerts: false });
  return { search_id: d.$id, deleted: true };
}
export const ACTION_NAMES = Object.freeze(Object.keys(ACTIONS));

async function requireAccount(fetchAccount, headers, body) {
  const jwt = extractJwt(headers, body);
  let account = null;
  if (jwt) {
    try {
      account = await fetchAccount(jwt);
    } catch {
      account = null;
    }
  }
  if (!account || typeof account.$id !== "string" || !account.$id) throw new HttpError(401, "Sign in again to continue.");
  return account;
}

/** depsFactory(req) -> { db, teams, fetchAccount, resolveMx? } */
export function createHandler(depsFactory) {
  return async ({ req, res, log, error }) => {
    if (req.method === "OPTIONS") return json(res, 204, {});
    if (req.method !== "POST") return json(res, 405, { success: false, error: "Method not allowed" });
    const body = parseBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { success: false, error: "Invalid JSON body" });
    const deps = (typeof depsFactory === "function" ? depsFactory(req) : depsFactory) || null;
    if (!deps || !deps.db || !deps.teams || !deps.fetchAccount) return json(res, 500, { success: false, error: "Missing Appwrite credentials" });
    try {
      const caller = await requireAccount(deps.fetchAccount, req.headers, body);
      const fn = Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
      if (!fn) return json(res, 400, { success: false, error: "Unknown action" });
      return json(res, 200, { success: true, ...(await fn({ ...deps, log: typeof log === "function" ? log : undefined }, caller, body)) });
    } catch (err) {
      if (err instanceof HttpError) return json(res, err.status, { success: false, error: err.message });
      if (typeof error === "function") error(`pharmalink-service: ${err.message || err}`);
      return json(res, 500, { success: false, error: "Request failed" });
    }
  };
}

export default createHandler((req) => {
  const d = restDeps(process.env, req.headers || {});
  if (!d) return null;
  const notify = notificationsEnabled(process.env);
  return { ...d, resolveMx: (domain) => dnsPromises.resolveMx(domain), notify, notifier: notify ? restNotifier(process.env) : null, p3: p3Enabled(process.env), p4: p4Enabled(process.env), employer: employerEnabled(process.env) };
});
