/**
 * Document permissions for company claims and pending catalog contributions.
 *
 * Appwrite ORs collection permissions with document permissions when document
 * security is on, so a collection-level read("any") or read("users") still
 * exposes every row. These strings are the document ACL set at create time:
 * the signed-in claimant can read their own row, and reviewers can read
 * (and, for claims, update) it. Guests and other users are not granted read.
 */

export const CLAIM_REVIEWER_LABELS = [
  "admin",
  "platform_admin",
  "super_admin",
  "reviewer",
] as const;

/**
 * Founder accounts already listed in scripts/provision-upgrade-collections.mjs.
 * Labels are set only from the Appwrite console (users cannot self-assign them).
 * Additional ids can be comma-separated in VITE_CLAIM_REVIEWER_USER_IDS.
 */
export const DEFAULT_CLAIM_REVIEWER_USER_IDS = [
  "6a6c9bf7001a0db7fa4e",
  "6a6306760014d22851d8",
] as const;

const USER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

const read = (role: string) => `read("${role}")`;
const update = (role: string) => `update("${role}")`;
const del = (role: string) => `delete("${role}")`;

export function assertAppwriteUserId(userId: string): string {
  const id = String(userId || "").trim();
  if (!USER_ID.test(id)) {
    throw new Error("Sign in before submitting a company claim. Nothing was saved.");
  }
  return id;
}

function configuredReviewerIds(): string[] {
  let raw = "";
  try {
    raw = String(
      (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
        ?.VITE_CLAIM_REVIEWER_USER_IDS || "",
    );
  } catch {
    raw = "";
  }
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((id) => USER_ID.test(id));
}

export function claimReviewerRoles(): string[] {
  const roles = new Set<string>();
  for (const label of CLAIM_REVIEWER_LABELS) roles.add(`label:${label}`);
  for (const id of DEFAULT_CLAIM_REVIEWER_USER_IDS) roles.add(`user:${id}`);
  for (const id of configuredReviewerIds()) roles.add(`user:${id}`);
  return [...roles];
}

/** Owner read, plus reviewer read and update. No guest or users read. */
export function pendingClaimPermissions(userId: string): string[] {
  const owner = `user:${assertAppwriteUserId(userId)}`;
  const perms = [read(owner)];
  for (const role of claimReviewerRoles()) {
    perms.push(read(role), update(role));
  }
  return [...new Set(perms)];
}

/**
 * Contributor can read and edit their own pending wiki row.
 * Reviewers can read it. Nobody else, including guests, is granted read.
 */
export function contributionDocumentPermissions(userId: string): string[] {
  const owner = `user:${assertAppwriteUserId(userId)}`;
  const perms = [read(owner), update(owner), del(owner)];
  for (const role of claimReviewerRoles()) perms.push(read(role));
  return [...new Set(perms)];
}

export function grantsPublicRead(permissions: readonly string[]): boolean {
  return permissions.some((permission) =>
    /read\("(any|users|guests)"\)/.test(permission),
  );
}
