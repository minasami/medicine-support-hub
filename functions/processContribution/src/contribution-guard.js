/**
 * Who caused this processContribution run, and what they may do.
 *
 * Identity comes only from headers Appwrite sets itself. For HTTP executions
 * Appwrite drops caller-supplied x-appwrite-* headers and writes
 * x-appwrite-trigger=http and x-appwrite-user-id (empty for anonymous callers).
 * For event executions it writes x-appwrite-trigger=event, x-appwrite-event and
 * x-appwrite-user-id of the account whose write raised the event. API-key writes
 * and this function's own writes leave that header empty. Console dashboard
 * writes (admin mode) set it to the console account id, which is not a user in
 * this project's Auth. Appwrite has no x-appwrite-user-type header (see
 * Workers/Functions.php). Two signals, both event-only and fail-closed:
 * a known console account id (even if a project user later squats that id),
 * or a definite Users.get user_not_found / typeless 404 when the id is not
 * already known.
 *
 * Rules:
 * - Anonymous HTTP callers get nothing. A body $id is never treated as an event.
 *   A malformed (non-empty, invalid) user header is refused, never read as "no user".
 * - Every write made while a non-reviewer user is the actor carries the
 *   sanitized fields (status pending, no applied_at / reviewed_at / reviewed_by,
 *   contributor_id = that user). So a client cannot approve, mark applied,
 *   spoof the contributor, or race an edit in between our read and our write:
 *   our write overwrites those fields and strips the client's update grant.
 * - Forced approval (status "approved" without applied_at) runs only for a
 *   trusted actor: console/API-key writes (events with no user, which include
 *   this function's own writes, always already sanitized), a verified reviewer,
 *   or a console-originated event (known console account id, or project
 *   Users.get returns user_not_found) against a row this function already owns.
 *   A console-account event on an unverified row is a no-op:
 *   sanitizing would rewrite contributor_id to the console id, and treating
 *   it as trusted would let a deleted project user's delayed event self-approve.
 * - A row the function has never written (no reviewer read on it, which a
 *   non-reviewer browser cannot grant) is put on "held" instead of being scored
 *   when a reviewer or schedule run reaches it: its contributor_id and status
 *   are unverified. A reviewer approves held rows in the console.
 */

export const REVIEWER_LABELS = ["admin", "reviewer"];
export const REVIEWER_TEAM_ID = "6a69695400002dade84d";
export const DEFAULT_REVIEWER_USER_IDS = ["6a6c9bf7001a0db7fa4e", "6a6306760014d22851d8"];
/** Console OAuth account that performed the live dashboard writes. Event-only; never a project reviewer. */
export const DEFAULT_CONSOLE_ACCOUNT_IDS = ["6a54a515b5b6ff3dd23d"];

const USER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
// Document / row ids may contain dots (Appwrite Key ids allow [A-Za-z0-9._-]), so the id is
// everything between "documents." / "rows." and the final ".create" / ".update".
// Console TablesDB writes set x-appwrite-event to
// databases.{db}.tables.{col}.rows.{id}.{create|update}. Official docs also list
// tablesdb.{db}.tables.{col}.rows.{id}.{create|update}. Collection events stay
// databases.{db}.collections.{col}.documents.{id}.{create|update}. Capture groups
// stay (database, collection-or-table, id, kind) on both shapes.
const CONTRIBUTIONS_EVENT_DATABASES =
  /^databases\.([^.]+)\.(?:collections|tables)\.([^.]+)\.(?:documents|rows)\.(.+)\.(create|update)$/;
const CONTRIBUTIONS_EVENT_TABLESDB =
  /^tablesdb\.([^.]+)\.tables\.([^.]+)\.rows\.(.+)\.(create|update)$/;

function matchContributionsEvent(event) {
  return event.match(CONTRIBUTIONS_EVENT_DATABASES) || event.match(CONTRIBUTIONS_EVENT_TABLESDB);
}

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
  const malformedUser = rawUser !== "" && !USER_ID.test(rawUser);
  const userId = malformedUser ? "" : rawUser;
  const match = matchContributionsEvent(event);
  const docId = match && USER_ID.test(match[3]) ? match[3] : "";
  return {
    trigger,
    event,
    userId,
    malformedUser,
    eventKind: docId ? match[4] : "",
    eventDatabase: docId ? match[1] : "",
    eventCollection: docId ? match[2] : "",
    eventDocId: docId,
  };
}

function extraReviewerIds(env = {}) {
  return String(env.CLAIM_REVIEWER_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter((id) => USER_ID.test(id));
}

function extraConsoleAccountIds(env = {}) {
  return String(env.CONSOLE_ACCOUNT_USER_IDS || "")
    .split(",")
    .map((part) => part.trim())
    .filter((id) => USER_ID.test(id));
}

/** Known console account ids are never treated as project reviewers, even if Auth later has that id. */
export function isKnownConsoleAccount(userId, env = {}) {
  const id = String(userId || "");
  if (!USER_ID.test(id)) return false;
  return DEFAULT_CONSOLE_ACCOUNT_IDS.includes(id) || extraConsoleAccountIds(env).includes(id);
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
    const confirmed = membership?.confirm === true;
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
  if (ctx?.malformedUser) throw new GuardError(400, "Invalid caller identity.");
  const userId = ctx?.userId || "";
  if (ctx?.trigger === "event") {
    if (!ctx.eventKind) throw new GuardError(400, "Unsupported event.");
    return {
      route: "event",
      source: "event",
      event: ctx.event,
      userId,
      eventKind: ctx.eventKind,
      eventDatabase: ctx.eventDatabase,
      eventCollection: ctx.eventCollection,
      eventDocId: ctx.eventDocId,
    };
  }
  if (ctx?.trigger === "schedule") {
    return { route: "pending", source: "schedule", userId: "" };
  }
  // HTTP (or anything else): a signed-in user is required.
  if (!userId) throw new GuardError(401, "Sign in to process a contribution.");
  if (body && body.vote && body.annotation_id) return { route: "vote", source: "http", userId };
  if (body && body.contribution_id != null) {
    if (typeof body.contribution_id !== "string" || !USER_ID.test(body.contribution_id)) {
      throw new GuardError(400, "A valid contribution_id is required.");
    }
    return { route: "contribution", source: "http", userId, contributionId: body.contribution_id };
  }
  if ((body && body.process_pending) || method === "GET") return { route: "pending", source: "http", userId };
  throw new GuardError(400, "Pass contribution_id, process_pending, or rely on collection events");
}

/** True when Users.get failed because the id is not a user in this project. Other errors fail closed. */
export function isMissingProjectUserError(err) {
  const type = String(err?.type || "").toLowerCase();
  if (type) return type === "user_not_found";
  return Number(err?.code) === 404;
}

/**
 * Console/API-key writes (event with no user) and schedules are trusted.
 * Project users must be verified reviewers. A console account id on an event
 * is flagged as consoleAccount (not trusted by itself): isTrustedForRow
 * grants trust only for a server-owned row.
 */
export function actorFor(routeInfo, reviewer, extras = {}) {
  const userId = routeInfo?.userId || "";
  const systemWrite = (routeInfo?.source === "event" || routeInfo?.source === "schedule") && !userId;
  const consoleAccount =
    Boolean(extras?.consoleAccount) && routeInfo?.source === "event" && Boolean(userId);
  return {
    userId,
    route: routeInfo?.route || "",
    source: routeInfo?.source || "http",
    reviewer: Boolean(reviewer),
    consoleAccount,
    trusted: systemWrite || Boolean(reviewer),
  };
}

/**
 * Resolves the actor from routeInfo and a project Users lookup.
 * Event + Users.get 404 => consoleAccount (the id is not in this project's Auth).
 * HTTP never gets that flag. Lookup errors other than not-found fail closed.
 */
export async function resolveActor(users, routeInfo, env = {}, log) {
  const userId = routeInfo?.userId || "";
  if (!userId) return actorFor(routeInfo, false);
  // Known console ids are event-only console actors, even if a project user later
  // signs up with the same id (Appwrite allows custom user ids). Never a reviewer.
  if (isKnownConsoleAccount(userId, env)) {
    return actorFor(routeInfo, false, { consoleAccount: routeInfo?.source === "event" });
  }
  if (DEFAULT_REVIEWER_USER_IDS.includes(userId) || extraReviewerIds(env).includes(userId)) {
    return actorFor(routeInfo, true);
  }
  try {
    const user = await users.get(userId);
    let memberships = [];
    try {
      const list = await users.listMemberships(userId);
      memberships = Array.isArray(list?.memberships) ? list.memberships : [];
    } catch (e) {
      log?.(`reviewer memberships ${userId}: ${e.message || e}`);
    }
    return actorFor(routeInfo, isReviewerAccount({ $id: userId, labels: user?.labels, memberships }, env));
  } catch (e) {
    log?.(`reviewer lookup ${userId}: ${e.message || e}`);
    const consoleAccount = routeInfo?.source === "event" && isMissingProjectUserError(e);
    return actorFor(routeInfo, false, { consoleAccount });
  }
}

/** Trusted system/reviewer actors, or a console-account event against a row we already own. */
export function isTrustedForRow(actor, contrib) {
  if (actor?.trusted) return true;
  return Boolean(actor?.consoleAccount && actor.source === "event" && isServerOwnedRow(contrib));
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
 * True when this function has written the row since this PR: it carries the
 * reviewer team read (a non-reviewer browser cannot grant it) and nobody holds
 * update or delete (legacy rows and client-created rows still do). No
 * non-reviewer can have changed such a row after our write.
 */
export function isServerOwnedRow(contrib) {
  const perms = Array.isArray(contrib?.$permissions) ? contrib.$permissions.map(String) : [];
  if (!perms.includes(`read("team:${REVIEWER_TEAM_ID}")`)) return false;
  return perms.every(isReadGrant);
}

/** Only read(...) grants. update, delete and write(...) (which Appwrite stores unexpanded) all disqualify. */
function isReadGrant(permission) {
  return /^read\(/.test(String(permission));
}

/**
 * Fields every write carries when the row's state is not server-verified and
 * the actor is the contributor. Notes are cleared too (a client could forge a reviewer note).
 */
export function untrustedFields(actor) {
  return {
    ...clientClaimReset(),
    contributor_id: String(actor?.userId || ""),
    notes: null,
    trust_score_at_submit: null,
  };
}

export const HOLD_NOTE = "Held: not processed when created; status and contributor_id are unverified.";

/**
 * How processOne must treat this row for this actor.
 * Returns { mode, reason? }:
 *  - "process": normal flow; force approval only when actor.trusted
 *  - "sanitize_then_process": the contributor's own unverified row; every write carries untrustedFields()
 *  - "noop": nothing to do (stale user event, or a reviewed row)
 *  - "hold": reviewer/schedule run on someone else's unverified row
 *  - "deny": HTTP caller is not the contributor or a reviewer
 */
export function contributionPlan(contrib, actor) {
  const owned = isServerOwnedRow(contrib);
  const contributor = String(contrib?.contributor_id || "");
  const perms = Array.isArray(contrib?.$permissions) ? contrib.$permissions.map(String) : [];
  // Only the user themself can grant read("user:<id>"), so on a row the function
  // has not written yet this is the proof that the caller created it.
  const createdByActor = Boolean(actor?.userId) && perms.includes(`read("user:${actor.userId}")`);
  const freshOwnRow =
    createdByActor && contributor === actor.userId && perms.every(isReadGrant);
  if (isTrustedForRow(actor, contrib)) {
    if (actor.source === "event") return { mode: "process" }; // console / API key / our own writes / console-account events
    if (owned) return { mode: "process" };
    // A reviewer's own fresh web submission (single-row HTTP before its create event).
    if (actor.route === "contribution" && freshOwnRow && !hasClientReviewClaims(contrib)) {
      return { mode: "sanitize_then_process" };
    }
    return { mode: "hold", reason: "unverified_row" };
  }
  if (actor?.consoleAccount && actor.source === "event") {
    // Not server-owned: do not sanitize (would set contributor_id to the console
    // id) and do not apply review fields a deleted project user may have set.
    return { mode: "noop", reason: "console_event_unverified_row" };
  }
  if (!actor?.userId) return { mode: "deny", reason: "no_actor" };
  if (actor.source === "event") {
    // After our write nobody but a reviewer can change the row, so this event is stale.
    if (owned) return { mode: "noop", reason: "stale_event" };
    return { mode: "sanitize_then_process" };
  }
  if (contributor !== actor.userId) return { mode: "deny", reason: "not_contributor" };
  // Already written by the function: the contributor's call never rewrites anything.
  if (owned) return { mode: "noop", reason: hasClientReviewClaims(contrib) ? "not_pending" : "already_processed" };
  if (!createdByActor) return { mode: "deny", reason: "not_contributor" };
  return { mode: "sanitize_then_process" };
}
