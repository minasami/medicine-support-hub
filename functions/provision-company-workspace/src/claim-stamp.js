/**
 * Reviewer access for a company claim and its proof file.
 *
 * A browser session can only grant permissions it already holds, so the
 * claimant creates the claim and the proof file with their own read access.
 * This module runs with the function's key, right after submit, and adds the
 * reviewer reads. It never grants read("any"), read("users"), or read("guests").
 *
 * The caller is the verified JWT account. They must be the claimant, the claim
 * must still be open, and the proof file must already be readable by them.
 */

import { CLAIM_PROOF_BUCKET } from "./collections.js";
import {
  DEFAULT_REVIEWER_USER_IDS,
  ProvisionError,
  REVIEWER_LABELS,
  REVIEWER_TEAM_ID,
} from "./provision.js";

const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
const LABEL_ID = /^[A-Za-z0-9]+$/;
const OPEN_STATUSES = new Set(["pending", "under_review"]);

function reviewerIds(env = {}) {
  const ids = new Set(DEFAULT_REVIEWER_USER_IDS);
  for (const part of String(env.CLAIM_REVIEWER_USER_IDS || "").split(",")) {
    const id = part.trim();
    if (RESOURCE_ID.test(id)) ids.add(id);
  }
  return [...ids];
}

/** Role strings (label, team, user) that may review claims. Same set the client used to request. */
export function claimReviewerRoles(env = {}) {
  const roles = new Set();
  for (const label of REVIEWER_LABELS) {
    if (LABEL_ID.test(label)) roles.add(`label:${label}`);
  }
  if (RESOURCE_ID.test(REVIEWER_TEAM_ID)) roles.add(`team:${REVIEWER_TEAM_ID}`);
  for (const id of reviewerIds(env)) roles.add(`user:${id}`);
  return [...roles];
}

function assertUserId(userId) {
  const id = String(userId || "").trim();
  if (!RESOURCE_ID.test(id)) throw new ProvisionError(401, "Authentication required");
  return id;
}

/** Claimant read/update/delete plus reviewer read. */
export function proofFileStampPermissions(userId, env = {}) {
  const owner = `user:${assertUserId(userId)}`;
  const perms = [`read("${owner}")`, `update("${owner}")`, `delete("${owner}")`];
  for (const role of claimReviewerRoles(env)) perms.push(`read("${role}")`);
  return [...new Set(perms)];
}

/** Claimant read plus reviewer read and update. Same ACL the claim had before the client stopped setting it. */
export function claimStampPermissions(userId, env = {}) {
  const owner = `user:${assertUserId(userId)}`;
  const perms = [`read("${owner}")`];
  for (const role of claimReviewerRoles(env)) perms.push(`read("${role}")`, `update("${role}")`);
  return [...new Set(perms)];
}

function proofFileIdOf(claim) {
  const direct = String(claim?.proof_file_id || "").trim();
  if (direct) return direct;
  // The client appends the marker last when the collection has no proof column, so take the last one.
  const matches = [...String(claim?.notes || "").matchAll(/(?:^|\n)proof_file_id=([A-Za-z0-9][A-Za-z0-9._-]{0,35})/g)];
  return matches.length ? matches[matches.length - 1][1] : "";
}

/** Role of an Appwrite permission string, or "" when it is not one. */
function permissionRole(permission, action) {
  const match = String(permission).match(/^(read|update|delete)\("([^"]*)"\)$/);
  return match && match[1] === action ? match[2] : "";
}

/**
 * The browser creates the proof file with read, update and delete for the claimant
 * and nobody else, so a file we are asked to stamp must still look like that.
 * A read-only grantee (for example a reviewer) must not be able to take over
 * another claimant's file by claiming it.
 */
function claimantOwnsProofFile(permissions, accountId) {
  const owner = `user:${accountId}`;
  const perms = Array.isArray(permissions) ? permissions : [];
  const holds = (action) => perms.some((permission) => permissionRole(permission, action) === owner);
  const othersMayWrite = perms.some((permission) => {
    const role = permissionRole(permission, "update") || permissionRole(permission, "delete");
    return Boolean(role) && role !== owner;
  });
  return holds("read") && holds("update") && holds("delete") && !othersMayWrite;
}

function storageError(err, fallback) {
  const status = Number(err?.status);
  const detail = String(err?.message || "").replace(/\s+/g, " ").trim().slice(0, 300);
  const out = new ProvisionError(status >= 400 && status < 600 ? status : 502, detail ? `${fallback} ${detail}` : fallback);
  return out;
}

/**
 * io: { getClaim, getFile, updateFilePermissions, updateClaimPermissions, bucketId }
 * Returns { claim_id, proof_file_id, file_stamped, claim_stamped }.
 */
export async function stampClaimAccess(io, account, body, env = {}) {
  const accountId = String(account?.$id || "");
  if (!accountId) throw new ProvisionError(401, "Authentication required");
  assertUserId(accountId);
  const claimId = String(body?.claimId || body?.claim_id || "").trim();
  if (!RESOURCE_ID.test(claimId)) throw new ProvisionError(400, "A valid claim id is required.");

  let claim;
  try {
    claim = await io.getClaim(claimId);
  } catch (err) {
    throw storageError(err, "The claim could not be read.");
  }
  if (!claim) throw new ProvisionError(404, "Claim not found");
  if (String(claim.user_id || "") !== accountId) {
    throw new ProvisionError(403, "Only the claimant can apply reviewer access to this claim.");
  }
  if (claim.is_approved === true || !OPEN_STATUSES.has(String(claim.status || "pending"))) {
    throw new ProvisionError(409, "This claim was already reviewed.");
  }

  const proofId = proofFileIdOf(claim);
  const requestedFile = String(body?.fileId || body?.file_id || "").trim();
  if (requestedFile && requestedFile !== proofId) {
    throw new ProvisionError(400, "The proof file does not belong to this claim.");
  }

  const bucketId = io.bucketId || CLAIM_PROOF_BUCKET;
  let fileStamped = false;
  if (proofId) {
    if (!RESOURCE_ID.test(proofId)) throw new ProvisionError(400, "The claim has an invalid proof file id.");
    let file;
    try {
      file = await io.getFile(bucketId, proofId);
    } catch (err) {
      throw storageError(err, "The proof file could not be read.");
    }
    if (!file) throw new ProvisionError(404, "The proof file was not found.");
    if (!claimantOwnsProofFile(file.$permissions, accountId)) {
      throw new ProvisionError(403, "The proof file does not belong to the signed-in claimant.");
    }
    try {
      await io.updateFilePermissions(bucketId, proofId, proofFileStampPermissions(accountId, env));
    } catch (err) {
      throw storageError(err, "Reviewer access could not be added to the proof file.");
    }
    fileStamped = true;
  }

  try {
    await io.updateClaimPermissions(claimId, claimStampPermissions(accountId, env));
  } catch (err) {
    throw storageError(err, "Reviewer access could not be added to the claim.");
  }
  return { claim_id: claimId, proof_file_id: proofId || null, file_stamped: fileStamped, claim_stamped: true };
}
