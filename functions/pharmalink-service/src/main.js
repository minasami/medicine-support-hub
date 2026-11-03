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
 * P1 has no payments: no action charges anyone, and nothing here grants a role except an admin approval.
 * Recruiter grants are pl_recruiters documents only: no Appwrite team, label or CRM access is created.
 */
import { createHash } from "node:crypto";
import { promises as dnsPromises } from "node:dns";
import { DB, HttpError, extractJwt, q, restDeps, uniqueId } from "./rx-access.js";
import {
  C, DEFAULT_COMMISSION_TERMS, EMPLOYMENT_TYPES, PROFESSIONAL_TYPES, WORKPLACE_TYPES,
  applicationDocPermissions, auditDocPermissions, canRecruiterMove, canWithdraw, companyDocPermissions, isAdmin,
  jobDocPermissions, normalizeCommissionTerms, POINT_ACTIONS, DAILY_POINTS_CAP, MUTUAL_CONFIRMATION_WINDOW_DAYS, pointsDocPermissions, confirmationDocPermissions, onboardingDocPermissions, profileDocPermissions, recruiterDocPermissions,
} from "./pl-access.js";
import { isValidDomain, normalizeDomain, runOnboardingChecks } from "./onboarding-checks.js";
import { claim, notificationsEnabled, restNotifier, statusMessages } from "./notify.js";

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
  const doc = await db.createDocument(
    DB, C.onboarding, uniqueId(),
    { requester_id: caller.$id, contact_email, company_name, company_domain, documents, notes: str(body.notes, 1000), status: "pending", checks: JSON.stringify(result.checks), checks_passed: result.all_passed },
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
      documents: d.documents || [], notes: d.notes || "", created_at: d.$createdAt || "", checks: JSON.parse(d.checks || "[]"), checks_passed: !!d.checks_passed,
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
export async function upsertProfile({ db }, caller, body) {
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
  };
  const existing = await first(db, C.profiles, [q.equal("user_id", caller.$id)]);
  const perms = profileDocPermissions(caller.$id, visibility);
  const doc = existing
    ? await db.updateDocument(DB, C.profiles, existing.$id, data, perms)
    : await db.createDocument(DB, C.profiles, uniqueId(), { ...data, user_id: caller.$id, verification_status: "unverified" }, perms);
  await audit(db, caller.$id, existing ? "profile.update" : "profile.create", "profile", doc.$id);
  return { profile_id: doc.$id };
}

// ---- jobs ----
export async function publishJob({ db }, caller, body) {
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
  const doc = await db.createDocument(
    DB, C.jobs, uniqueId(),
    {
      company_id, company_name: company.name, posted_by: caller.$id, title, description, requirements: str(body.requirements, 5000),
      employment_type, workplace_type, city: str(body.city, 64), country: str(body.country, 64), skills: strList(body.skills, 30, 48),
      status: "published", published_at: nowIso(), closes_at,
    },
    jobDocPermissions(),
  );
  await audit(db, caller.$id, "job.publish", "job", doc.$id, company_id);
  return { job_id: doc.$id };
}
async function setJobStatus({ db }, caller, body, to) {
  const job = await getOr404(db, C.jobs, str(body.job_id, 36), "Job");
  await requireRecruiter(db, caller.$id, job.company_id);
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
export async function apply({ db }, caller, body) {
  const job = await getOr404(db, C.jobs, str(body.job_id, 36), "Job");
  if (job.status !== "published" || (job.closes_at && new Date(job.closes_at).getTime() <= Date.now())) throw new HttpError(409, "This job is not accepting applications");
  const profile = await first(db, C.profiles, [q.equal("user_id", caller.$id)]);
  if (!profile) throw new HttpError(400, "Create your profile first");
  const id = applicationId(job.$id, caller.$id);
  let doc;
  try {
    doc = await db.createDocument(
      DB, C.applications, id,
      {
        job_id: job.$id, company_id: job.company_id, applicant_id: caller.$id, profile_id: profile.$id, cover_note: str(body.cover_note, 5000),
        status: "submitted", reviewed_by: "", hired_at: null, hire_confirmed_by_candidate: false, hire_confirmed_at: null, commission_terms_ref: "",
      },
      applicationDocPermissions(caller.$id),
    );
  } catch (e) {
    if (e.status === 409 || e.code === 409) throw new HttpError(409, "You already applied to this job");
    throw e;
  }
  await audit(db, caller.$id, "application.submit", "application", doc.$id, job.company_id);
  return { application_id: doc.$id, status: "submitted" };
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
  const r = await db.listDocuments(DB, C.applications, [q.equal("job_id", job.$id), q.equal("company_id", job.company_id), q.limit(100)]);
  return { applications: (r.documents || []).map((a) => ({ id: a.$id, profile_id: a.profile_id, status: a.status, cover_note: a.cover_note || "", hired_at: a.hired_at || null, hire_confirmed_by_candidate: !!a.hire_confirmed_by_candidate })) };
}
export async function setApplicationStatus(deps, caller, body) {
  const { db } = deps;
  const a = await getOr404(db, C.applications, str(body.application_id, 36), "Application");
  await requireRecruiter(db, caller.$id, a.company_id);
  const to = str(body.to, 20);
  if (!canRecruiterMove(a.status, to)) throw new HttpError(409, `Not allowed: ${a.status} -> ${to}`);
  // `hired` records a date only: it never changes any role, grant or charge.
  await db.updateDocument(DB, C.applications, a.$id, { status: to, reviewed_by: caller.$id, ...(to === "hired" ? { hired_at: nowIso() } : {}) });
  await audit(db, caller.$id, `application.${to}`, "application", a.$id, a.company_id, { from: a.status });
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
export async function confirmHire({ db }, caller, body) {
  const a = await getOr404(db, C.applications, str(body.application_id, 36), "Application");
  if (a.applicant_id !== caller.$id) throw new HttpError(404, "Application not found");
  if (a.status !== "hired") throw new HttpError(409, "Only a hired application can be confirmed");
  if (a.hire_confirmed_by_candidate) throw new HttpError(409, "Already confirmed");
  const company = await getOr404(db, C.companies, a.company_id, "Company");
  const at = nowIso();
  const ref = JSON.stringify({ company_id: company.$id, terms: JSON.parse(company.commission_terms || JSON.stringify(DEFAULT_COMMISSION_TERMS)), at });
  await db.updateDocument(DB, C.applications, a.$id, { hire_confirmed_by_candidate: true, hire_confirmed_at: at, commission_terms_ref: ref });
  await audit(db, caller.$id, "application.hire_confirmed", "application", a.$id, a.company_id);
  return { application_id: a.$id, hire_confirmed_by_candidate: true };
}

// ---- contribution points (P1 data model) ----
const dayStart = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z").toISOString();
/** Writes a PENDING ledger entry, enforcing the daily cap. Never negative; never derived from body payment fields. */
async function addPoints(db, uid, action, ref_id, reason) {
  const pts = POINT_ACTIONS[action];
  if (!pts) throw new HttpError(400, "Not a point-earning action");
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
};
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
  return { ...d, resolveMx: (domain) => dnsPromises.resolveMx(domain), notify, notifier: notify ? restNotifier(process.env) : null };
});
