/**
 * Pharmalink (P1) access rules, shared by pharmalink-service and its tests.
 * Pure functions only: no network, no Appwrite client.
 */
export const C = Object.freeze({
  companies: "pl_companies",
  recruiters: "pl_recruiters",
  onboarding: "pl_onboarding_requests",
  jobs: "pl_jobs",
  applications: "pl_applications",
  profiles: "pl_profiles",
  audit: "pl_audit",
  points: "pl_points_ledger",
  confirmations: "pl_experience_confirmations",
  notifications: "pl_notification_state",
  reviewItems: "pl_review_items",
  savedSearches: "pl_saved_searches",
});
export const ADMIN_LABELS = Object.freeze(["admin", "platform_admin", "super_admin"]);
export const ADMIN_TEAM_ID = process.env.PHARMALINK_ADMIN_TEAM_ID || "marketplace_admins";
/** Role.label is alphanumeric. Underscore names in ADMIN_LABELS stay on isAdmin checks only. */
const LABEL_ID = /^[A-Za-z0-9]+$/;
const permissionLabels = (labels) => labels.filter((label) => LABEL_ID.test(label));

// Fields taken from the live Supabase /jobs schema (supabase/migrations/20260716190000_pharma_professional_network.sql).
export const EMPLOYMENT_TYPES = Object.freeze(["full_time", "part_time", "contract", "internship", "temporary"]);
export const WORKPLACE_TYPES = Object.freeze(["on_site", "hybrid", "remote"]);
export const PROFESSIONAL_TYPES = Object.freeze([
  "medical_representative", "sales_representative", "pharmacist", "pharmacy_assistant",
  "product_manager", "medical_scientific_liaison", "specialist", "other",
]);
export const JOB_STATUSES = Object.freeze(["published", "closed", "expired"]);
export const APPLICATION_STATUSES = Object.freeze(["submitted", "reviewing", "shortlisted", "interview", "accepted", "declined", "hired", "withdrawn"]);

/** Recruiter-driven status machine. `withdrawn` is applicant-only; `hired`/`declined`/`withdrawn` are final. */
export const RECRUITER_TRANSITIONS = Object.freeze({
  submitted: ["reviewing", "declined"],
  reviewing: ["shortlisted", "declined"],
  shortlisted: ["interview", "declined"],
  interview: ["accepted", "declined"],
  accepted: ["hired", "declined"],
});
export const FINAL_STATUSES = Object.freeze(["declined", "hired", "withdrawn"]);
export const canRecruiterMove = (from, to) => (RECRUITER_TRANSITIONS[from] || []).includes(to);
export const canWithdraw = (from) => !FINAL_STATUSES.includes(from);

// ---- commission terms (data only in P1; nothing is charged) ----
/** Owner default (3 Nov 2026): 15% of the first month's salary. */
export const DEFAULT_COMMISSION_TERMS = Object.freeze({ type: "percent_first_month", rate: 15 });
export const CURRENCIES = Object.freeze(["EGP", "USD"]);
/** Validates admin-supplied terms. Returns normalized terms or null. Only admins may call paths that use this. */
export function normalizeCommissionTerms(t) {
  if (t == null) return { ...DEFAULT_COMMISSION_TERMS };
  if (typeof t !== "object") return null;
  if (t.type === "percent_first_month") {
    const rate = Number(t.rate);
    return Number.isFinite(rate) && rate > 0 && rate <= 100 ? { type: "percent_first_month", rate } : null;
  }
  if (t.type === "flat") {
    const amount = Number(t.amount);
    const currency = String(t.currency || "").toUpperCase();
    return Number.isFinite(amount) && amount > 0 && amount <= 10_000_000 && CURRENCIES.includes(currency) ? { type: "flat", amount, currency } : null;
  }
  return null;
}

// ---- permissions (node-appwrite wire format) ----
const perm = (kind, r) => `${kind}("${r}")`;
const user = (id) => {
  if (!/^[A-Za-z0-9._-]{1,36}$/.test(String(id))) throw new Error("invalid user id");
  return `user:${id}`;
};
export const adminRead = () => [
  ...permissionLabels(ADMIN_LABELS).map((l) => perm("read", `label:${l}`)),
  perm("read", `team:${ADMIN_TEAM_ID}`),
];
export const companyDocPermissions = () => [perm("read", "any")];
export const jobDocPermissions = () => [perm("read", "any")];
export const recruiterDocPermissions = (uid) => [perm("read", user(uid)), ...adminRead()];
export const onboardingDocPermissions = (uid) => [perm("read", user(uid)), ...adminRead()];
/** Applications: applicant + admins. Recruiters read them only through the function (company-scoped). */
export const applicationDocPermissions = (applicantId) => [perm("read", user(applicantId)), ...adminRead()];
export const profileDocPermissions = (uid, visibility) => (visibility === "public" ? [perm("read", "users")] : [perm("read", user(uid)), ...adminRead()]);
export const auditDocPermissions = () => adminRead();
/** P3: a job held for admin review is not publicly readable until released. */
export const heldDocPermissions = () => adminRead();
/** No pl_* collection grants any client create/update/delete: pharmalink-service is the only writer. */
export const COLLECTION_PERMISSIONS = Object.freeze(Object.fromEntries(Object.values(C).map((c) => [c, []])));

// ---- identity ----
export async function isAdmin(account, teams) {
  const labels = Array.isArray(account?.labels) ? account.labels : [];
  if (labels.some((l) => ADMIN_LABELS.includes(l))) return true;
  try {
    return !!(teams && (await teams.isMember(ADMIN_TEAM_ID, account.$id)));
  } catch {
    return false;
  }
}

// ---- contribution points (P1: data model only; P3 builds the rest) ----
/** Only verified actions earn points. Ratings never earn points. No negative values exist. */
export const POINT_ACTIONS = Object.freeze({
  experience_confirmation_accepted: 10,
  verified_profile_completed: 10,
  evidence_backed_strength: 5,
  referral_hire_confirmed: 20,
  company_sla_status_updates: 5,
  employer_confirmed_past_employment: 10,
});
export const POINT_STATUSES = Object.freeze(["pending", "granted", "reversed"]);
/** TODO(owner): placeholder values. */
export const DAILY_POINTS_CAP = 50;
export const MUTUAL_CONFIRMATION_WINDOW_DAYS = 30;
export const pointsDocPermissions = (uid) => [perm("read", user(uid)), ...adminRead()];
export const confirmationDocPermissions = (confirmerId, subjectId) => [perm("read", user(confirmerId)), perm("read", user(subjectId)), ...adminRead()];

/** P4: a saved search is readable by its owner (and admins) only. */
export const savedSearchDocPermissions = (uid) => [perm("read", user(uid)), ...adminRead()];
