/**
 * MedS Hub Jobs — employer job-posting pilot (pure rules, no network). DEFAULT OFF.
 *
 * Function env PHARMALINK_EMPLOYER_ENABLED=true turns the employer actions on in pharmalink-service;
 * when unset every employer action answers 404 "Not enabled" and nothing is read or written.
 *
 * Model shown to employers (no payment code anywhere in this pilot):
 *   - Browsing and receiving candidates is free.
 *   - 15% of the first month's salary, only after a confirmed hire.
 *   - No upfront payment.
 *
 * Storage reuses existing, already-provisioned collections (no new collection or attribute):
 *   - A submission is a pl_review_items document (kind "employer_job", status "pending"), readable by
 *     admins only. The employer contact (name, email) lives ONLY there, never on a public document.
 *   - On admin approval pharmalink-service creates a public pl_jobs document with public fields only
 *     (company name, title, city, requirements, type). company_id is EMPLOYER_COMPANY_ID so recruiter
 *     actions (which need a pl_companies grant) can never act on it, and /jobs can list only these.
 */
export const EMPLOYER_KIND = "employer_job";
/** Marker company id for admin-approved employer submissions (no pl_companies document has this id). */
export const EMPLOYER_COMPANY_ID = "employer_submission";
/** Version of the consent + terms copy shown on the form (apps/web/src/lib/pharmalink/employer.ts must match). */
export const EMPLOYER_TERMS_VERSION = "pl-employer-2026-12-v1";
/** The only commercial term in this pilot. Data only: nothing is invoiced or charged. */
export const EMPLOYER_TERMS = Object.freeze({ type: "percent_first_month", rate: 15, upfront: 0, charged_only_after: "confirmed_hire" });
/** Anti-spam: at most this many pending submissions per signed-in account. */
export const MAX_PENDING_PER_ACCOUNT = 3;
/**
 * Approved jobs close automatically (pharmalink-cron expiry) after this many days.
 * TODO(owner): agreed default, decided by the owner on 2026-12-03. Keep as 60 unless the owner changes it.
 */
export const APPROVED_JOB_DAYS = 60;
/**
 * Deterministic pl_jobs document id for an approved employer submission (Appwrite id, 1–36).
 * The same submission always maps to the same id, so a concurrent or retried approve cannot create a second job.
 */
export function approvedJobId(itemId) {
  const stem = String(itemId || "").replace(/[^A-Za-z0-9._-]/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 33);
  if (!stem) throw new Error("invalid submission id");
  return `j_${stem}`;
}
/** Admin queue page size (capped read; no full scan). */
export const QUEUE_LIMIT = 50;

export const LIMITS = Object.freeze({
  company_name: [2, 160],
  contact_name: [2, 120],
  contact_email: [6, 254],
  title: [3, 200],
  city: [2, 64],
  requirement: [2, 300],
  requirements_min: 1,
  requirements_max: 8,
});
const EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "internship", "temporary"];
const WORKPLACE_TYPES = ["on_site", "hybrid", "remote"];
const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** Plain text only: strips tags and control characters, collapses whitespace. */
export function clean(v, max) {
  if (typeof v !== "string") return "";
  return v
    .replace(/<[^>]*>/g, " ")
    .split("")
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
/** Requirements arrive as an array or a newline-separated string (commas stay inside one requirement). */
export function requirementList(v) {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n\r]+/) : [];
  const out = [];
  for (const item of raw) {
    const s = clean(String(item ?? ""), LIMITS.requirement[1]);
    if (s.length >= LIMITS.requirement[0] && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

export function employerEnabled(env = process.env) {
  return String(env?.PHARMALINK_EMPLOYER_ENABLED ?? "") === "true";
}

/**
 * Validates the post-a-job form. Returns { ok: true, value } or { ok: false, errors: { field: code } }.
 * Body fields that are not on the form (status, company_id, posted_by, commission, price, ...) are ignored.
 */
export function validateEmployerJob(body) {
  const b = body && typeof body === "object" ? body : {};
  const errors = {};
  const len = (field, value) => {
    const [min, max] = LIMITS[field];
    if (value.length < min || value.length > max) errors[field] = "length";
  };
  const value = {
    company_name: clean(b.company_name, LIMITS.company_name[1]),
    contact_name: clean(b.contact_name, LIMITS.contact_name[1]),
    contact_email: clean(b.contact_email, LIMITS.contact_email[1]).toLowerCase(),
    title: clean(b.title, LIMITS.title[1]),
    city: clean(b.city, LIMITS.city[1]),
    requirements: requirementList(b.requirements),
    employment_type: EMPLOYMENT_TYPES.includes(b.employment_type) ? b.employment_type : "full_time",
    workplace_type: WORKPLACE_TYPES.includes(b.workplace_type) ? b.workplace_type : "on_site",
  };
  for (const f of ["company_name", "contact_name", "title", "city"]) len(f, value[f]);
  if (!EMAIL.test(value.contact_email)) errors.contact_email = "invalid";
  if (value.requirements.length < LIMITS.requirements_min) errors.requirements = "required";
  else if (value.requirements.length > LIMITS.requirements_max) errors.requirements = "too_many";
  if (b.consent !== true) errors.consent = "required";
  if (b.terms_version !== EMPLOYER_TERMS_VERSION) errors.terms_version = "mismatch";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}

/** Public pl_jobs fields for an approved submission. Never includes contact name/email or account email. */
export function approvedJobDoc(value, { submitterId, nowMs }) {
  const requirements = value.requirements.map((r) => `- ${r}`).join("\n");
  return {
    company_id: EMPLOYER_COMPANY_ID,
    company_name: value.company_name,
    posted_by: submitterId,
    title: value.title,
    // pl_jobs.description is required; the pilot form has no free-text description, so it repeats the requirements.
    description: `${value.title} — ${value.city}\n${requirements}`.slice(0, 20000),
    requirements: requirements.slice(0, 5000),
    employment_type: value.employment_type,
    workplace_type: value.workplace_type,
    city: value.city,
    country: "",
    skills: [],
    status: "published",
    published_at: new Date(nowMs).toISOString(),
    closes_at: new Date(nowMs + APPROVED_JOB_DAYS * 864e5).toISOString(),
  };
}

/** What /jobs may render for a pl_jobs document: approved employer jobs that are open, never held, public fields only. */
export function publicEmployerJob(doc, nowMs = Date.now()) {
  if (!doc || doc.company_id !== EMPLOYER_COMPANY_ID || doc.status !== "published" || doc.held === true) return null;
  if (doc.closes_at && Date.parse(doc.closes_at) <= nowMs) return null;
  return {
    id: doc.$id,
    company_name: doc.company_name,
    title: doc.title,
    city: doc.city || "",
    requirements: String(doc.requirements || "").split("\n").map((l) => l.replace(/^-\s*/, "").trim()).filter(Boolean),
    employment_type: doc.employment_type,
    workplace_type: doc.workplace_type,
    published_at: doc.published_at || "",
  };
}
