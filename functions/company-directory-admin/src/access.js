/**
 * Server-side admin/staff gate for company-directory-admin.
 * Body-supplied roles or user ids are ignored. The caller comes from a
 * verified Appwrite Account JWT only.
 */

export const FUNCTION_ID = "company-directory-admin";
export const DATABASE_ID = "medicine_support_hub";

export const COLLECTIONS = {
  overrides: "company_directory_overrides",
  mergeRequests: "company_merge_requests",
  pairReviews: "company_pair_reviews",
};

export const OVERRIDE_KINDS = new Set(["alias", "hide", "rename", "merge_target"]);
export const MERGE_STATUSES = new Set(["pending", "approved", "rejected", "undone"]);
export const PAIR_DECISIONS = new Set(["same", "different", "deferred"]);

const ADMIN_LABELS = new Set([
  "admin",
  "platform_admin",
  "super_admin",
  "reviewer",
  "staff",
]);

const FOUNDER_ADMIN_EMAILS = new Set([
  "jesussavedmina@gmail.com",
  "mina.s.saad@pharma.asu.edu.eg",
  "mina.s.tawfik@armaniousfoundation.org",
]);

/** Same reviewer user ids used by provision-company-workspace. */
const DEFAULT_REVIEWER_USER_IDS = new Set([
  "6a6c9bf7001a0db7fa4e",
  "6a6306760014d22851d8",
]);

export class DirectoryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function normalizeEmail(email) {
  return String(email || "").toLowerCase().trim();
}

export function normalizeSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isDirectoryAdmin(account, env = {}) {
  if (!account || !account.$id) return false;
  if (DEFAULT_REVIEWER_USER_IDS.has(account.$id)) return true;
  const extra = String(env.DIRECTORY_ADMIN_USER_IDS || env.CLAIM_REVIEWER_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (extra.includes(account.$id)) return true;
  if (FOUNDER_ADMIN_EMAILS.has(normalizeEmail(account.email))) return true;
  const labels = Array.isArray(account.labels) ? account.labels : [];
  return labels.some((label) => ADMIN_LABELS.has(String(label || "").toLowerCase().trim()));
}

export function requireUser(account) {
  if (!account || !account.$id) {
    throw new DirectoryError(401, "Sign in to continue.");
  }
  return account;
}

export function requireAdmin(account, env = {}) {
  const user = requireUser(account);
  if (!isDirectoryAdmin(user, env)) {
    throw new DirectoryError(403, "Only platform administrators or staff can manage the company directory.");
  }
  return user;
}

export function mapPairDecisionIn(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "not_duplicate") return "different";
  if (raw === "related_distinct") return "deferred";
  if (PAIR_DECISIONS.has(raw)) return raw;
  throw new DirectoryError(400, "Decision must be same, different, or deferred.");
}

export function mapPairDecisionOut(value) {
  if (value === "different") return "not_duplicate";
  if (value === "deferred") return "related_distinct";
  return value;
}

export function isOfficialOverrideKind(kind) {
  return kind === "rename" || kind === "merge_target";
}

export function clip(value, size) {
  const text = String(value || "").trim();
  return text ? text.slice(0, size) : "";
}
