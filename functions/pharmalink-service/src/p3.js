/**
 * Pharmalink P3 pure rules: fit signals, licence/profile checks, spam/duplicate flags, badges/levels.
 * No network, no Appwrite client. Nothing here ranks, filters, rejects or verifies anyone.
 */
export const p3Enabled = (env = process.env) => String(env.PHARMALINK_P3_ENABLED ?? "") === "true";

const norm = (s) => String(s ?? "").trim().toLowerCase();

// ---- fit signals (facts only; never a score, never used for ordering or filtering of lists) ----
/**
 * Returns the same factual object to the candidate and to the recruiter.
 * licence: "none" | "on_file" | "confirmed_by_admin" (never "verified").
 */
export function fitSignals(job, profile) {
  const jobSkills = [...new Set((job?.skills || []).map(norm).filter(Boolean))];
  const have = new Set((profile?.skills || []).map(norm));
  const matched = jobSkills.filter((s) => have.has(s));
  const jc = norm(job?.city);
  const minYears = Number.isInteger(job?.min_years_experience) ? job.min_years_experience : null;
  const years = Number.isInteger(profile?.years_experience) ? profile.years_experience : 0;
  const licence = profile?.licence_status === "confirmed_by_admin" ? "confirmed_by_admin" : profile?.licence_status === "submitted" ? "on_file" : "none";
  return {
    skills: { matched: matched.length, listed: jobSkills.length, text: jobSkills.length ? `meets ${matched.length}/${jobSkills.length} listed skills` : "no skills listed" },
    city: { job: job?.city || "", candidate: profile?.city || "", match: jc ? jc === norm(profile?.city) : null, remote: job?.workplace_type === "remote" },
    licence: { status: licence, text: licence === "confirmed_by_admin" ? "licence confirmed by an admin" : licence === "on_file" ? "licence on file (not yet confirmed)" : "no licence on file" },
    experience: { years, required: minYears, meets: minYears === null ? null : years >= minYears, text: minYears === null ? `${years} years of experience` : `${years} of ${minYears}+ years asked` },
  };
}

/**
 * Whether to SUGGEST a job to an open-to-work candidate. Suggestion only: the candidate decides whether to apply.
 * Rule: open to work, suggestions not turned off, and at least one listed skill (or no skills listed),
 * and the city matches or the job is remote / has no city.
 */
export function suggestionFits(job, profile) {
  if (!profile?.open_to_work || profile.job_suggestions === false) return false;
  const f = fitSignals(job, profile);
  const skillsOk = f.skills.listed === 0 || f.skills.matched > 0;
  const cityOk = f.city.remote || f.city.match !== false;
  return skillsOk && cityOk;
}

// ---- licence + profile checks ----
/** TODO(owner): PLACEHOLDER syndicate (licence) number format. Configurable via PHARMALINK_LICENCE_PATTERN. */
export const DEFAULT_LICENCE_PATTERN = "^[0-9]{4,8}$";
export const LICENCE_FILE_TYPES = Object.freeze(["application/pdf", "image/jpeg", "image/png"]);
export const LICENCE_MAX_BYTES = 5 * 1024 * 1024;
/** Result is only ever "format_ok" or "needs_review". An admin confirms; a check never verifies. */
export const CHECK_RESULTS = Object.freeze(["format_ok", "needs_review"]);
export function licencePattern(env = process.env) {
  try {
    return new RegExp(env.PHARMALINK_LICENCE_PATTERN || DEFAULT_LICENCE_PATTERN);
  } catch {
    return new RegExp(DEFAULT_LICENCE_PATTERN);
  }
}
export function checkLicence({ number, file }, pattern = licencePattern()) {
  const checks = [
    { id: "number_format", pass: pattern.test(String(number ?? "").trim()), detail: "placeholder format (TODO owner)" },
    { id: "file_present", pass: !!file },
    { id: "file_type", pass: !!file && LICENCE_FILE_TYPES.includes(file.mimeType), detail: file?.mimeType || "" },
    { id: "file_size", pass: !!file && Number(file.sizeOriginal) > 0 && Number(file.sizeOriginal) <= LICENCE_MAX_BYTES },
  ];
  return { result: checks.every((c) => c.pass) ? "format_ok" : "needs_review", checks };
}
export const PROFILE_REQUIRED = Object.freeze(["full_name", "headline", "summary", "city", "skills", "years_experience"]);
export function profileCompleteness(p) {
  const missing = PROFILE_REQUIRED.filter((k) => (k === "skills" ? !(p?.skills || []).length : k === "years_experience" ? !Number.isInteger(p?.years_experience) : !String(p?.[k] ?? "").trim()));
  if (!["submitted", "confirmed_by_admin"].includes(p?.licence_status)) missing.push("licence");
  return { complete: missing.length === 0, missing, result: missing.length === 0 ? "format_ok" : "needs_review" };
}
export const PROFILE_REMINDER_MAX = 3;

// ---- spam / duplicate flags (hold for an admin; never delete, never reject) ----
const LINK_RE = /https?:\/\/|www\./gi;
const PHONE_RE = /(?:\+?\d[\s-]?){9,}/g;
export const SPAM_LIMITS = Object.freeze({ links: 3, phones: 2, applicationsPerDay: 25, duplicateWindowDays: 14 });
export function textFlags(text) {
  const t = String(text ?? "");
  const out = [];
  if ((t.match(LINK_RE) || []).length > SPAM_LIMITS.links) out.push("many_links");
  if ((t.match(PHONE_RE) || []).length > SPAM_LIMITS.phones) out.push("many_phone_numbers");
  return out;
}
export function jobFlags(job, recentCompanyJobs) {
  const out = textFlags(`${job.title}\n${job.description}\n${job.requirements || ""}`);
  if (recentCompanyJobs.some((j) => norm(j.title) === norm(job.title))) out.push("duplicate_title");
  return out;
}
export function applicationFlags(app, todaysApplicationsByUser) {
  const out = textFlags(app.cover_note);
  if (todaysApplicationsByUser >= SPAM_LIMITS.applicationsPerDay) out.push("high_volume");
  return out;
}
export function onboardingFlags(req, others) {
  const out = textFlags(req.notes);
  if (others.some((o) => o.company_domain === req.company_domain || norm(o.company_name) === norm(req.company_name))) out.push("duplicate_request");
  return out;
}

// ---- badges / levels (public). Never a ranking, never a total, never a list of users. ----
/** TODO(owner): placeholder thresholds and names. */
export const LEVELS = Object.freeze([
  { min: 0, id: "new", en: "New member", ar: "عضو جديد" },
  { min: 25, id: "contributor", en: "Contributor", ar: "مساهم" },
  { min: 100, id: "trusted", en: "Trusted contributor", ar: "مساهم موثوق" },
]);
export const BADGES = Object.freeze({
  experience_confirmation_accepted: { en: "Confirms colleagues", ar: "يؤكد خبرات الزملاء" },
  verified_profile_completed: { en: "Complete profile", ar: "ملف مكتمل" },
  evidence_backed_strength: { en: "Evidence-backed strengths", ar: "نقاط قوة موثقة" },
  referral_hire_confirmed: { en: "Successful referral", ar: "ترشيح ناجح" },
  company_sla_status_updates: { en: "Timely updates", ar: "تحديثات في الوقت المناسب" },
  employer_confirmed_past_employment: { en: "Employment confirmed", ar: "خبرة مؤكدة من صاحب العمل" },
});
export function publicStanding(entries) {
  const granted = entries.filter((e) => e.status === "granted" && e.points > 0);
  const total = granted.reduce((n, e) => n + e.points, 0);
  const level = [...LEVELS].reverse().find((l) => total >= l.min);
  const badges = [...new Set(granted.map((e) => e.action))].filter((a) => BADGES[a]).map((a) => ({ id: a, ...BADGES[a] }));
  return { level: { id: level.id, en: level.en, ar: level.ar }, badges };
}

/** TODO(owner): placeholder SLA for "timely status updates" (first status change after submission). */
export const SLA_FIRST_UPDATE_DAYS = 7;
