/**
 * Document ACL for drug_contributions.
 *
 * Pending and rejected rows stay owner + reviewers.
 * Approved and applied rows also get read("any"), so collection-level
 * read("any") can be removed without hiding those documents.
 * Rejecting or reverting a row drops that public grant.
 *
 * From-scratch results (no current permissions, no extra reviewer env)
 * match apps/web/src/lib/claim-access.ts contributionPermissionsForStatus.
 * scripts/tests/contribution-public-read.test.mjs fails if they drift.
 */

export const PUBLIC_READ = 'read("any")';

const PUBLIC_READ_GRANT = /^read\("(any|users|guests)"\)$/;
const USER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

export const REVIEWER_LABELS = ["admin", "platform_admin", "super_admin", "reviewer"];

export const DEFAULT_REVIEWER_USER_IDS = [
  "6a6c9bf7001a0db7fa4e",
  "6a6306760014d22851d8",
];

const read = (role) => `read("${role}")`;
const update = (role) => `update("${role}")`;
const del = (role) => `delete("${role}")`;

export function isPublicContributionStatus(status) {
  const value = String(status || "").trim().toLowerCase();
  return value === "approved" || value === "applied";
}

function extraReviewerIds() {
  const raw = String(
    process.env.CLAIM_REVIEWER_USER_IDS || process.env.VITE_CLAIM_REVIEWER_USER_IDS || "",
  );
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((id) => USER_ID.test(id));
}

export function contributionReviewerRoles() {
  const roles = new Set();
  for (const label of REVIEWER_LABELS) roles.add(`label:${label}`);
  for (const id of DEFAULT_REVIEWER_USER_IDS) roles.add(`user:${id}`);
  for (const id of extraReviewerIds()) roles.add(`user:${id}`);
  return [...roles];
}

export function samePermissionSet(current, desired) {
  const norm = (list) =>
    [...new Set((Array.isArray(list) ? list : []).map((permission) => String(permission)))].sort();
  const left = norm(current);
  const right = norm(desired);
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/**
 * Document ACL for `status`.
 * Non-public grants already on the document are kept, so a reviewer id
 * written at create time is not dropped. Public grants are removed, then
 * read("any") is added only for approved and applied rows.
 */
export function contributionPermissionsForStatus(userId, status, currentPermissions = []) {
  const perms = [];
  const current = Array.isArray(currentPermissions) ? currentPermissions : [];
  for (const permission of current) {
    const text = String(permission);
    if (PUBLIC_READ_GRANT.test(text)) continue;
    perms.push(text);
  }
  const id = String(userId || "").trim();
  if (USER_ID.test(id)) {
    const owner = `user:${id}`;
    perms.push(read(owner), update(owner), del(owner));
  }
  for (const role of contributionReviewerRoles()) perms.push(read(role));
  if (isPublicContributionStatus(status)) perms.push(PUBLIC_READ);
  return [...new Set(perms)];
}

export function contributionUpdate(contrib, data, status) {
  return {
    data,
    permissions: contributionPermissionsForStatus(
      contrib?.contributor_id,
      status,
      contrib?.$permissions,
    ),
  };
}

/**
 * Permission-only patch. Null when $permissions already match, so a
 * follow-up update event does not write again.
 */
export function contributionPermissionPatch(contrib, status) {
  const permissions = contributionPermissionsForStatus(
    contrib?.contributor_id,
    status,
    contrib?.$permissions,
  );
  if (samePermissionSet(contrib?.$permissions, permissions)) return null;
  return {
    data: { status: String(contrib?.status || status) },
    permissions,
  };
}

const WRITE_ACTIONS = new Set(["add_public_read", "remove_public_read"]);

function withoutPublicRead(permissions) {
  return permissions.filter((permission) => !PUBLIC_READ_GRANT.test(permission));
}

/**
 * Backfill plan.
 * Approved/applied rows that lack read("any") gain it; every other grant stays.
 * Pending/rejected rows that still have read("any"|"users"|"guests") lose only
 * that public grant (historical creates stored it on the document). Owner and
 * reviewer grants are kept. Rows already in the desired shape are skipped,
 * so a second run is a no-op.
 */
export function planContributionPublicRead(documents) {
  const rows = Array.isArray(documents) ? documents : [];
  const actions = [];
  for (const doc of rows) {
    const id = String(doc?.$id || "");
    const current = Array.isArray(doc?.$permissions) ? doc.$permissions.map(String) : [];
    const status = String(doc?.status || "");
    if (!isPublicContributionStatus(status)) {
      const to = withoutPublicRead(current);
      if (to.length === current.length) {
        actions.push({ id, status, action: "skip", reason: "not_approved" });
      } else {
        actions.push({
          id,
          status,
          action: "remove_public_read",
          reason: "not_approved",
          from: current,
          to,
        });
      }
      continue;
    }
    if (current.includes(PUBLIC_READ)) {
      actions.push({ id, status, action: "skip", reason: "already_public" });
      continue;
    }
    actions.push({
      id,
      status,
      action: "add_public_read",
      from: current,
      to: [...current, PUBLIC_READ],
    });
  }
  return {
    examined: rows.length,
    toUpdate: actions.filter((action) => WRITE_ACTIONS.has(action.action)),
    skipped: actions.filter((action) => action.action === "skip"),
    actions,
  };
}

export async function applyPublicReadPlan(plan, { apply = false, write } = {}) {
  const writes = [];
  if (!apply) return { apply: false, writes };
  if (typeof write !== "function") {
    throw new Error("apply requires a write function");
  }
  for (const item of plan?.toUpdate || []) {
    await write(item);
    writes.push(item.id);
  }
  return { apply: true, writes };
}
