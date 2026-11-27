/**
 * Document permissions for company claims and catalog contributions.
 *
 * Appwrite ORs collection permissions with document permissions when document
 * security is on, so a collection-level read("any") or read("users") still
 * exposes every row. These strings are the document ACL set at create time:
 * the signed-in claimant can read their own row, and reviewers can read
 * (and, for claims, update) it. Guests are not granted read on a pending row.
 *
 * Approved and applied drug_contributions also get read("any"). The public
 * catalog reads medicines, not this collection; the document grant exists so
 * collection-level read("any") can be removed without hiding approved rows.
 * processContribution is the copy that runs on status changes
 * (functions/processContribution/src/contribution-permissions.js).
 *
 * Appwrite Role.label identifiers are alphanumeric only. `platform_admin` and
 * `super_admin` are not permission roles (checks that read a user's labels may
 * still look for them). Reviewer access also includes the Medicine Support Hub
 * Management team, the same team on company_profile_claims.
 */

/** Permission labels. Must match /^[A-Za-z0-9]+$/. */
export const CLAIM_REVIEWER_LABELS = ["admin", "reviewer"] as const;

/** Medicine Support Hub Management. */
export const CLAIM_REVIEWER_TEAM_ID = "6a69695400002dade84d";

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
const LABEL_ID = /^[A-Za-z0-9]+$/;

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
  for (const label of CLAIM_REVIEWER_LABELS) {
    if (LABEL_ID.test(label)) roles.add(`label:${label}`);
  }
  if (USER_ID.test(CLAIM_REVIEWER_TEAM_ID)) roles.add(`team:${CLAIM_REVIEWER_TEAM_ID}`);
  for (const id of DEFAULT_CLAIM_REVIEWER_USER_IDS) roles.add(`user:${id}`);
  for (const id of configuredReviewerIds()) roles.add(`user:${id}`);
  return [...roles];
}

/**
 * Claim document ACL the browser asks for: the claimant's own read only.
 * A browser session cannot grant reviewer roles it does not hold, so asking for
 * them makes Appwrite answer 401. The provision-company-workspace function adds
 * the reviewer roles right after submit (see stampedClaimPermissions).
 */
export function pendingClaimPermissions(userId: string): string[] {
  return [read(`user:${assertAppwriteUserId(userId)}`)];
}

/**
 * Claim ACL after the function stamps reviewer access: owner read, plus
 * reviewer read and update. No guest or users read. The function builds the same
 * set (functions/provision-company-workspace/src/claim-stamp.js); a test keeps them equal.
 */
export function stampedClaimPermissions(userId: string): string[] {
  const owner = `user:${assertAppwriteUserId(userId)}`;
  const perms = [read(owner)];
  for (const role of claimReviewerRoles()) {
    perms.push(read(role), update(role));
  }
  return [...new Set(perms)];
}

/** Proof file ACL after stamping: owner read/update/delete plus reviewer read. */
export function stampedProofFilePermissions(userId: string): string[] {
  const owner = `user:${assertAppwriteUserId(userId)}`;
  const perms = [read(owner), update(owner), del(owner)];
  for (const role of claimReviewerRoles()) perms.push(read(role));
  return [...new Set(perms)];
}

export function contributionIsPublicStatus(status: string | null | undefined): boolean {
  const value = String(status || "").trim().toLowerCase();
  return value === "approved" || value === "applied";
}

/**
 * Owner read/update/delete plus reviewer read.
 * read("any") is included only for approved and applied rows.
 * An empty or invalid user id (anonymized approved row) keeps reviewer read
 * and, when approved, public read — it does not invent an owner.
 */
export function contributionPermissionsForStatus(
  userId: string | null | undefined,
  status: string | null | undefined,
): string[] {
  const perms: string[] = [];
  const id = String(userId || "").trim();
  if (USER_ID.test(id)) {
    const owner = `user:${id}`;
    perms.push(read(owner), update(owner), del(owner));
  }
  for (const role of claimReviewerRoles()) perms.push(read(role));
  if (contributionIsPublicStatus(status)) perms.push(read("any"));
  return [...new Set(perms)];
}

/**
 * Wiki row ACL the browser asks for: the contributor's own read, update and
 * delete, and nothing else. A browser session can only grant roles it holds,
 * so asking for reviewer roles (label, team or other users) makes Appwrite
 * answer 401 for every contributor who is not a reviewer.
 * processContribution adds the reviewer reads on the create event and when the
 * browser runs it right after submit (see stampedContributionPermissions).
 * Not world-readable.
 */
export function contributionDocumentPermissions(userId: string): string[] {
  const owner = `user:${assertAppwriteUserId(userId)}`;
  return [read(owner), update(owner), del(owner)];
}

/**
 * Pending wiki row ACL after processContribution stamps reviewer access:
 * owner read/update/delete plus reviewer read. The function builds the same
 * set (functions/processContribution/src/contribution-permissions.js); a test
 * keeps them equal.
 */
export function stampedContributionPermissions(userId: string): string[] {
  return contributionPermissionsForStatus(assertAppwriteUserId(userId), "pending");
}

export function grantsPublicRead(permissions: readonly string[]): boolean {
  return permissions.some((permission) =>
    /read\("(any|users|guests)"\)/.test(permission),
  );
}
