/**
 * MedS Hub Jobs employer pilot — pure client rules (no network). Mirrors
 * functions/pharmalink-service/src/employer.js; scripts/tests/pharmalink-employer.test.mjs checks the constants match.
 * The server re-validates everything; this only gives early, localized feedback.
 */
export const EMPLOYER_TERMS_VERSION = "pl-employer-2026-12-v1";
export const EMPLOYER_COMPANY_ID = "employer_submission";
export const EMPLOYERS_PATH = "/jobs/employers";
export const ADMIN_EMPLOYER_JOBS_PATH = "/admin/pharmalink/jobs";
/** Public /jobs list page size (capped, cursor-paginated). */
export const JOBS_PAGE_SIZE = 20;
export const REQUIREMENTS_MAX = 8;

export type EmployerJobForm = {
  company_name: string;
  contact_name: string;
  contact_email: string;
  title: string;
  city: string;
  requirements: string;
  employment_type: string;
  workplace_type: string;
  consent: boolean;
};
export type EmployerFieldError = "length" | "invalid" | "required" | "too_many";

export const EMPLOYMENT_TYPE_LABELS: Record<string, [string, string]> = {
  full_time: ["Full time", "دوام كامل"],
  part_time: ["Part time", "دوام جزئي"],
  contract: ["Contract", "عقد"],
  internship: ["Internship", "تدريب"],
  temporary: ["Temporary", "مؤقت"],
};
export const WORKPLACE_TYPE_LABELS: Record<string, [string, string]> = {
  on_site: ["On site", "في مقر العمل"],
  hybrid: ["Hybrid", "هجين"],
  remote: ["Remote", "عن بُعد"],
};

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const clean = (v: string, max: number) => v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function requirementLines(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/[\n\r]+/)) {
    const s = clean(line, 300);
    if (s.length >= 2 && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s);
  }
  return out;
}

export function validateEmployerForm(f: EmployerJobForm): Partial<Record<keyof EmployerJobForm, EmployerFieldError>> {
  const e: Partial<Record<keyof EmployerJobForm, EmployerFieldError>> = {};
  const len = (k: keyof EmployerJobForm, min: number, max: number) => {
    const v = clean(String(f[k] ?? ""), max + 1);
    if (v.length < min || v.length > max) e[k] = "length";
  };
  len("company_name", 2, 160);
  len("contact_name", 2, 120);
  len("title", 3, 200);
  len("city", 2, 64);
  if (!EMAIL.test(f.contact_email.trim())) e.contact_email = "invalid";
  const reqs = requirementLines(f.requirements);
  if (reqs.length === 0) e.requirements = "required";
  else if (reqs.length > REQUIREMENTS_MAX) e.requirements = "too_many";
  if (f.consent !== true) e.consent = "required";
  return e;
}

/** Request body for submit_employer_job. Only form fields; the server ignores anything else. */
export function employerSubmitBody(f: EmployerJobForm) {
  return {
    company_name: f.company_name.trim(),
    contact_name: f.contact_name.trim(),
    contact_email: f.contact_email.trim(),
    title: f.title.trim(),
    city: f.city.trim(),
    requirements: requirementLines(f.requirements),
    employment_type: f.employment_type,
    workplace_type: f.workplace_type,
    consent: f.consent === true,
    terms_version: EMPLOYER_TERMS_VERSION,
  };
}

export type PublicEmployerJob = {
  id: string;
  company_name: string;
  title: string;
  city: string;
  requirements: string[];
  employment_type: string;
  workplace_type: string;
  published_at: string;
};
type JobDoc = Record<string, unknown> & { $id?: string };

/** Only admin-approved employer jobs that are open and not held; public fields only. Same rule as the server. */
export function publicEmployerJob(doc: JobDoc | null | undefined, nowMs = Date.now()): PublicEmployerJob | null {
  if (!doc || doc.company_id !== EMPLOYER_COMPANY_ID || doc.status !== "published" || doc.held === true) return null;
  if (typeof doc.closes_at === "string" && doc.closes_at && Date.parse(doc.closes_at) <= nowMs) return null;
  return {
    id: String(doc.$id || ""),
    company_name: String(doc.company_name || ""),
    title: String(doc.title || ""),
    city: String(doc.city || ""),
    requirements: String(doc.requirements || "")
      .split("\n")
      .map((l) => l.replace(/^-\s*/, "").trim())
      .filter(Boolean),
    employment_type: String(doc.employment_type || ""),
    workplace_type: String(doc.workplace_type || ""),
    published_at: String(doc.published_at || ""),
  };
}
/** Fields requested from pl_jobs for /jobs (Query.select). posted_by and other internal fields are not fetched. */
export const PUBLIC_JOB_FIELDS = ["$id", "company_id", "company_name", "title", "city", "requirements", "employment_type", "workplace_type", "status", "held", "published_at", "closes_at"] as const;

/** Model copy (EN, AR). Plain statements only: no stats, no claims about candidates or hires. */
export const EMPLOYER_MODEL: ReadonlyArray<[string, string]> = [
  ["Browsing MedS Hub Jobs and receiving candidates is free.", "تصفح MedS Hub Jobs واستقبال المرشحين مجاني."],
  ["You pay 15% of the hired person's first month's salary, and only after a confirmed hire.", "تدفع 15% من راتب الشهر الأول للشخص الذي تم تعيينه، وبعد تأكيد التعيين فقط."],
  ["There is no upfront payment, no subscription and no posting fee.", "لا يوجد أي دفع مقدم، ولا اشتراك، ولا رسوم نشر."],
];
