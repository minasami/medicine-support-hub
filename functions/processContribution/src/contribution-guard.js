/**
 * Who caused this processContribution run, and what they may do.
 *
 * Identity comes only from headers Appwrite sets itself. For HTTP executions
 * Appwrite drops caller-supplied x-appwrite-* headers and writes
 * x-appwrite-trigger=http and x-appwrite-user-id (empty for anonymous callers).
 * For event executions it writes x-appwrite-trigger=event, x-appwrite-event and
 * x-appwrite-user-id of the user whose write raised the event (empty when the
 * write came from the console or an API key, including this function's own writes).
 *
 * Rules:
 * - Anonymous HTTP callers get nothing. A body $id is never treated as an event.
 * - A row created or edited by a signed-in user who is not a reviewer is
 *   reset to pending: clients cannot approve, mark applied, or set reviewer fields.
 * - Forced approval (status "approved" without applied_at) runs only for a
 *   trusted actor: console/API-key writes, or a verified reviewer.
 * - TrustScore auto-approval uses the server-derived user, never a client-set
 *   contributor_id that differs from it.
 */

export const REVIEWER_LABELS = ["admin", "reviewer"];
export const REVIEWER_TEAM_ID = "6a69695400002dade84d";
export const DEFAULT_REVIEWER_USER_IDS = ["6a6c9bf7001a0db7fa4e", "6a6306760014d22851d8"];

const USER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
const CONTRIBUTIONS_EVENT = /^databases\.[^.]+\.collections\.[^.]+\.documents\.[^.]+\.(create|update)$/;

export class GuardError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function header(headers, name) {
  const source = headers && typeof headers === "object" ? headers : {};
  const direct = source[name];
  if (direct != null) return String(direct);
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(source)) {
    if (String(key).toLowerCase() === lower && value != null) return String(value);
  }
  return "";
}

/** { trigger, event, userId, eventKind } from Appwrite-set headers only. */
export function requestContext(headers) {
  const trigger = header(headers, "x-appwrite-trigger").trim().toLowerCase();
  const event = header(headers, "x-appwrite-event").trim();
  const rawUser = header(headers, "x-appwrite-user-id").trim();
  const userId = USER_ID.test(rawUser) ? rawUser : "";
  const match = event.match(CONTRIBUTIONS_EVENT);
  return { trigger, event, userId, eventKind: match ? match[1] : "" };
}

function extraReviewerIds(env = {}) {
  return String(env.CLAIM_REVIEWER_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter((id) => USER_ID.test(id));
}

/**
 * Same semantics as provision-company-workspace callerMayProvision: a hardcoded
 * or configured reviewer id, an admin/reviewer label, or membership of the
 * management team. `account` = { $id, labels, memberships: [{ teamId }] }.
 */
export function isReviewerAccount(account, env = {}) {
  const id = String(account?.$id || "");
  if (!USER_ID.test(id)) return false;
  if (DEFAULT_REVIEWER_USER_IDS.includes(id)) return true;
  if (extraReviewerIds(env).includes(id)) return true;
  const labels = Array.isArray(account?.labels) ? account.labels.map(String) : [];
  if (labels.some((label) => REVIEWER_LABELS.includes(label))) return true;
  const memberships = Array.isArray(account?.memberships) ? account.memberships : [];
  return memberships.some((membership) => {
    const teamId = membership?.teamId || membership?.team$Id;
    const confirmed = membership?.confirm !== false;
    return teamId === REVIEWER_TEAM_ID && confirmed;
  });
}

/**
 * Loads labels and memberships with the function key. Fails closed: any lookup
 * error means "not a reviewer".
 */
export async function loadReviewerStatus(users, userId, env = {}, log) {
  if (!USER_ID.test(String(userId || ""))) return false;
  if (DEFAULT_REVIEWER_USER_IDS.includes(userId) || extraReviewerIds(env).includes(userId)) return true;
  try {
    const user = await users.get(userId);
    let memberships = [];
    try {
      const list = await users.listMemberships(userId);
      memberships = Array.isArray(list?.memberships) ? list.memberships : [];
    } catch (e) {
      log?.(`reviewer memberships ${userId}: ${e.message || e}`);
    }
    return isReviewerAccount({ $id: userId, labels: user?.labels, memberships }, env);
  } catch (e) {
    log?.(`reviewer lookup ${userId}: ${e.message || e}`);
    return false;
  }
}

/**
 * What this request is allowed to do.
 * Returns { route, source, userId } or throws GuardError.
 * route: "event" | "contribution" | "pending" | "vote"
 */
export function routeRequest(ctx, body = {}, method = "POST") {
  const userId = ctx?.userId || "";
  if (ctx?.trigger === "event") {
    if (!ctx.eventKind) throw new GuardError(400, "Unsupported event.");
    return { route: "event", source: "event", userId };
  }
  if (ctx?.trigger === "schedule") {
    return { route: "pending", source: "schedule", userId: "" };
  }
  // HTTP (or anything else): a signed-in user is required.
  if (!userId) throw new GuardError(401, "Sign in to process a contribution.");
  if (body && body.vote && body.annotation_id) return { route: "vote", source: "http", userId };
  if (body && body.contribution_id) {
    if (!USER_ID.test(String(body.contribution_id))) throw new GuardError(400, "A valid contribution_id is required.");
    return { route: "contribution", source: "http", userId };
  }
  if ((body && body.process_pending) || method === "GET") return { route: "pending", source: "http", userId };
  throw new GuardError(400, "Pass contribution_id, process_pending, or rely on collection events");
}

/** Console/API-key writes (event with no user) and schedules are trusted; users must be reviewers. */
export function actorFor(routeInfo, reviewer) {
  const userId = routeInfo?.userId || "";
  const systemWrite = (routeInfo?.source === "event" || routeInfo?.source === "schedule") && !userId;
  return {
    userId,
    source: routeInfo?.source || "http",
    reviewer: Boolean(reviewer),
    trusted: systemWrite || Boolean(reviewer),
  };
}

const REVIEW_FIELDS = ["applied_at", "reviewed_at", "reviewed_by"];

/** True when a row carries review state a client is not allowed to set. */
export function hasClientReviewClaims(contrib) {
  const status = String(contrib?.status || "pending").trim().toLowerCase();
  if (status !== "pending") return true;
  return REVIEW_FIELDS.some((field) => contrib?.[field] != null && String(contrib[field]) !== "");
}

/** Data patch that puts a client-claimed row back to plain pending. */
export function clientClaimReset() {
  return { status: "pending", applied_at: null, reviewed_at: null, reviewed_by: null };
}

/**
 * How processOne must treat this row for this actor.
 * Returns { mode, reset?, reason? }:
 *  - "process": normal flow (force approval allowed only when actor.trusted)
 *  - "reset_then_process": write clientClaimReset() first, then process as pending
 *  - "permissions_only": just keep the ACL right for the current status
 *  - "deny": caller may not touch this row (HTTP only)
 */
export function contributionPlan(contrib, actor) {
  if (actor?.trusted) return { mode: "process" };
  const contributor = String(contrib?.contributor_id || "");
  const claims = hasClientReviewClaims(contrib);
  if (actor?.source === "event") {
    // A non-reviewer user wrote this row. Whatever review state they set is not theirs to set.
    const mismatch = !actor.userId || contributor !== actor.userId;
    return {
      mode: claims ? "reset_then_process" : "process",
      autoApprove: !mismatch,
      reason: mismatch ? "contributor_mismatch" : undefined,
    };
  }
  // HTTP by a signed-in non-reviewer.
  if (!actor?.userId || contributor !== actor.userId) {
    return { mode: "deny", reason: "not_contributor" };
  }
  if (claims) return { mode: "permissions_only", reason: "not_pending" };
  return { mode: "process", autoApprove: true };
}
