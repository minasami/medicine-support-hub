/**
 * mood-indicator-service — the ONLY writer of mood reports, reporter credibility, mood scores and the
 * score audit log. NOT DEPLOYED: creating the function and its tables needs owner approval
 * (docs/proposals/mood-indicator-appwrite.md).
 *
 * Caller identity comes ONLY from the session JWT Appwrite injects (x-appwrite-user-jwt header), verified
 * against /account. Nothing in the body identifies the caller.
 *
 * POST { action: "submit_report", subject_type, subject_key, product_ref?, dose, duration_days, age_band, sex,
 *        scores: {anxiety, low_mood, irritability, sleep_disruption, euphoria}, onset_days?, stopped_early?,
 *        free_text?, attested: true }                                   (any signed-in user)
 * POST { action: "my_reports" }                                        (signed-in user; reporter-safe fields only)
 * POST { action: "list_queue", cursor? }                                (reviewer)
 * POST { action: "moderate", report_id, decision: "approve"|"reject"|"outlier"|"spam", note? } (reviewer)
 * POST { action: "sweep_banned", reporter_id }                         (reviewer; next batch of a banned reporter)
 * POST { action: "recompute", subject_type, subject_key }               (reviewer; after research review)
 *
 * Reads are always capped and scoped to one subject or one user; never a catalog-wide scan.
 */
import { createHash } from "node:crypto";
import {
  CREDIBILITY_START, FOOD_SUBJECTS, MOODS, SUBJECT_KEY_PATTERN, SUBJECT_TYPES, MIN_REPORTS_FOR_COMMUNITY_NUMBER, REPORT_WINDOW_DAYS,
  REPORTER_SAFE_FIELDS, calculateFinalScore, flagReport, reviewerPermissions, nextCredibility, redactFreeText, reportBucket, reportPermissions, scoreChangeAudit, validateReport,
} from "./mood-core.js";

export const T = Object.freeze({
  claims: process.env.MOOD_CLAIMS_TABLE || "mood_research_claims",
  reports: process.env.MOOD_REPORTS_TABLE || "mood_reports",
  credibility: process.env.MOOD_CREDIBILITY_TABLE || "mood_reporter_credibility",
  scores: process.env.MOOD_SCORES_TABLE || "mood_scores",
  audit: process.env.MOOD_AUDIT_TABLE || "mood_score_audit",
});
/** Management team (same id processContribution / provision-company-workspace use for reviewers). */
export const REVIEWER_TEAM_ID = process.env.MOOD_REVIEWER_TEAM_ID || "6a69695400002dade84d";
/** Only platform admins by label; everyone else must be a confirmed Management team member. */
export const REVIEWER_LABELS = ["admin"];
export const MAX_REPORTS_PER_DAY = 10;
const MAX_CLAIMS = 100;
const MAX_CLAIM_PAGES = 5;
const SPAM_BATCH = 100; // per call; updates run in parallel chunks of 10
const affects = (st) => st === "approved" || st === "outlier"; // only these statuses are scored
const MAX_RECOMPUTE_SUBJECTS = 10; // keeps a synchronous moderate call well inside the execution timeout
const REPORT_PAGE = 100;
const MAX_REPORT_PAGES = 20; // ≤ 2000 reports per subject per recompute
const PRIORITY_RANK = { urgent: 3, high: 2, normal: 1 };

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const q = {
  equal: (attribute, value) => JSON.stringify({ method: "equal", attribute, values: Array.isArray(value) ? value : [value] }),
  greaterThan: (attribute, value) => JSON.stringify({ method: "greaterThan", attribute, values: [value] }),
  orderDesc: (attribute) => JSON.stringify({ method: "orderDesc", attribute }),
  limit: (n) => JSON.stringify({ method: "limit", values: [n] }),
  cursorAfter: (id) => JSON.stringify({ method: "cursorAfter", values: [id] }),
  isNull: (attribute) => JSON.stringify({ method: "isNull", attribute }),
  isNotNull: (attribute) => JSON.stringify({ method: "isNotNull", attribute }),
};
const has = (obj, key) => typeof key === "string" && Object.hasOwn(obj, key);
const isConflict = (e) => e?.status === 409 || e?.code === 409;

const hashId = (prefix, ...parts) => prefix + createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32);
export const reportRowId = (userId, type, key, now) => hashId("mr_", userId, type, key, String(reportBucket(now)));
export const scoreRowId = (type, key, mood) => hashId("ms_", type, key, mood);

export async function isReviewer(account, teams) {
  const labels = Array.isArray(account?.labels) ? account.labels.map(String) : [];
  if (labels.some((l) => REVIEWER_LABELS.includes(l))) return true;
  try {
    return !!(teams && (await teams.isMember(REVIEWER_TEAM_ID, account.$id)));
  } catch {
    return false; // fail closed
  }
}

async function getOrNull(db, table, id) {
  try {
    return await db.getDocument(table, id);
  } catch (e) {
    if (e.status === 404 || e.code === 404) return null;
    throw e;
  }
}

function requireSubject(body) {
  const type = String(body.subject_type || "");
  const key = String(body.subject_key || "");
  if (!SUBJECT_TYPES.includes(type) || !SUBJECT_KEY_PATTERN.test(key)) throw new HttpError(400, "Unknown subject");
  // Foods come from a fixed list; medicine ingredient keys come from catalog scientific names.
  if (type !== "medicine_ingredient" && !FOOD_SUBJECTS.some((f) => f.key === key && f.type === type)) throw new HttpError(400, "Unknown subject");
  return { type, key };
}

async function loadCredibility(db, userId) {
  const row = await getOrNull(db, T.credibility, userId);
  return row ? { credibility: Number(row.credibility ?? CREDIBILITY_START), banned: !!row.banned, row } : { credibility: CREDIBILITY_START, banned: false, row: null };
}

async function saveCredibility(db, userId, cur, next, counters) {
  const data = { user_id: userId, credibility: next.credibility, banned: next.banned, ...counters };
  // Owner may read their own credibility; reviewers read all. Nobody but this function writes.
  const perms = [`read("user:${userId}")`, `read("team:${REVIEWER_TEAM_ID}")`, `read("label:admin")`];
  await upsert(db, T.credibility, userId, data, perms, !!cur.row);
}

/** Create, or update when the row exists (also when a concurrent call created it first). */
async function upsert(db, table, id, data, perms, exists) {
  if (exists) return db.updateDocument(table, id, data, perms);
  try {
    return await db.createDocument(table, id, data, perms);
  } catch (e) {
    if (!isConflict(e)) throw e;
    return db.updateDocument(table, id, data, perms);
  }
}

// ---------------------------------------------------------------------------
export async function submitReport(deps, caller, body, now = new Date()) {
  const problems = validateReport(body);
  if (problems.length) throw new HttpError(400, `Check these fields: ${problems.join(", ")}`);
  const { type, key } = requireSubject(body);
  const { db } = deps;
  // Anonymous sessions have neither an e-mail nor a phone: no anonymous reports.
  if (!caller.email && !caller.phone) throw new HttpError(403, "Sign in with an account to share your experience.");
  const cred = await loadCredibility(db, caller.$id);
  if (cred.banned) throw new HttpError(403, "Reporting is not available for this account.");

  const since = new Date(now.getTime() - REPORT_WINDOW_DAYS * 86_400_000).toISOString();
  const recent = await db.listDocuments(T.reports, [
    q.equal("reporter_id", caller.$id), q.equal("subject_type", type), q.equal("subject_key", key), q.greaterThan("$createdAt", since), q.limit(1),
  ]);
  if ((recent.documents || []).length) throw new HttpError(429, "You already reported this in the last 30 days. Thank you!");
  // Global cap so one account cannot flood the queue across many subjects.
  const today = await db.listDocuments(T.reports, [
    q.equal("reporter_id", caller.$id), q.greaterThan("$createdAt", new Date(now.getTime() - 86_400_000).toISOString()), q.limit(MAX_REPORTS_PER_DAY),
  ]);
  if ((today.documents || []).length >= MAX_REPORTS_PER_DAY) throw new HttpError(429, "Daily report limit reached. Please try again tomorrow.");

  // Research 0–5 per mood for the divergence flag: at most 5 rows for this one subject.
  const scoreRows = await db.listDocuments(T.scores, [q.equal("subject_key", key), q.equal("subject_type", type), q.limit(MOODS.length)]);
  const researchScores = {};
  for (const r of scoreRows.documents || []) if (typeof r.research_score === "number") researchScores[r.mood] = r.research_score;

  const freeText = redactFreeText(body.free_text);
  const flags = flagReport({ scores: body.scores, free_text: freeText }, researchScores);
  const data = {
    reporter_id: caller.$id,
    subject_type: type,
    subject_key: key,
    product_ref: body.product_ref ? String(body.product_ref).slice(0, 64) : null,
    dose: String(body.dose).trim().slice(0, 80),
    duration_days: body.duration_days,
    age_band: body.age_band,
    sex: body.sex,
    ...Object.fromEntries(MOODS.map((m) => [`score_${m}`, body.scores[m]])),
    onset_days: body.onset_days ?? null,
    stopped_early: body.stopped_early ?? null,
    free_text: freeText || null,
    attested: true,
    status: "pending",
    flags: flags.flags,
    priority_rank: PRIORITY_RANK[flags.priority],
    reporter_credibility: cred.credibility,
  };
  try {
    await db.createDocument(T.reports, reportRowId(caller.$id, type, key, now), data, reportPermissions(caller.$id, REVIEWER_TEAM_ID));
  } catch (e) {
    if (isConflict(e)) throw new HttpError(429, "You already reported this in the last 30 days. Thank you!");
    throw e;
  }
  // The reporter never sees moderation flags; only whether to show crisis resources.
  return { status: "pending", show_crisis_resources: flags.show_crisis_resources };
}

export async function listQueue(deps, caller, body) {
  if (!(await isReviewer(caller, deps.teams))) throw new HttpError(403, "Reviewers only");
  const queries = [q.equal("status", "pending"), q.orderDesc("priority_rank"), q.limit(25)];
  const hasCursor = body.cursor !== undefined && body.cursor !== null && body.cursor !== "";
  if (hasCursor && !(typeof body.cursor === "string" && /^[A-Za-z0-9_]{1,36}$/.test(body.cursor))) throw new HttpError(400, "Invalid cursor");
  const withCursor = hasCursor;
  if (withCursor) queries.push(q.cursorAfter(body.cursor));
  let reports;
  try {
    reports = await deps.db.listDocuments(T.reports, queries);
  } catch (e) {
    if (withCursor && [400, 404].includes(e.status ?? e.code)) throw new HttpError(400, "Invalid cursor");
    throw e;
  }
  const alerts = await deps.db.listDocuments(T.scores, [q.equal("divergence_alert", true), q.limit(25)]);
  return { reports: reports.documents || [], divergence_alerts: alerts.documents || [] };
}

async function loadSubjectReports(db, type, key) {
  const out = [];
  let cursor = null;
  for (let page = 0; page < MAX_REPORT_PAGES; page++) {
    // Newest first, so the cap drops the oldest reports, never the newest.
    const qs = [q.equal("subject_key", key), q.equal("subject_type", type), q.equal("status", ["approved", "outlier"]), q.orderDesc("$createdAt"), q.limit(REPORT_PAGE)];
    if (cursor) qs.push(q.cursorAfter(cursor));
    const r = await db.listDocuments(T.reports, qs);
    const docs = r.documents || [];
    out.push(...docs);
    if (docs.length < REPORT_PAGE) break;
    cursor = docs[docs.length - 1].$id;
  }
  return out;
}

/** Recompute the 5 mood rows for one subject and write an audit entry for each visible change. */
export async function recomputeSubject(deps, type, key, reason, actorId, detail = "", now = new Date()) {
  const { db } = deps;
  // Only reviewed, non-interaction claims can score; filtering in the query keeps drafts from using up the cap.
  const claims = [];
  let ccursor = null;
  for (let page = 0; page < MAX_CLAIM_PAGES; page++) {
    const qs = [q.equal("subject_key", key), q.equal("subject_type", type), q.isNotNull("reviewed_by"), q.isNull("interaction_with"), q.limit(MAX_CLAIMS)];
    if (ccursor) qs.push(q.cursorAfter(ccursor));
    const docs = (await db.listDocuments(T.claims, qs)).documents || [];
    claims.push(...docs);
    if (docs.length < MAX_CLAIMS) break;
    ccursor = docs[docs.length - 1].$id;
  }
  const rows = await loadSubjectReports(db, type, key);
  // One read for the five existing score rows, then the five moods in parallel.
  const existing = (await db.listDocuments(T.scores, [q.equal("subject_type", type), q.equal("subject_key", key), q.limit(MOODS.length)])).documents || [];
  const results = await Promise.all(MOODS.map(async (mood) => {
    const reports = rows.map((r) => ({ score: Number(r[`score_${mood}`]), credibility: Number(r.reporter_credibility ?? CREDIBILITY_START), created_at: r.$createdAt, status: r.status }));
    const next = calculateFinalScore(key, mood, { claims, reports, now });
    const id = scoreRowId(type, key, mood);
    const prev = existing.find((r) => r.$id === id) || null;
    const data = {
      subject_type: type,
      subject_key: key,
      mood,
      research_score: next.research.score,
      research_confidence: next.research.confidence,
      studies_count: next.research.studies,
      labels_count: next.research.labels,
      // Aggregate only, and only once there are enough reports that no single person's answer shows.
      community_score: next.community.reports >= MIN_REPORTS_FOR_COMMUNITY_NUMBER ? next.community.score : null,
      community_reports: next.community.reports,
      hidden_outliers: next.community.hidden_outliers,
      confidence: next.confidence,
      final_score: next.final_score,
      badge: next.badge,
      divergence_alert: next.divergence_alert,
    };
    await upsert(db, T.scores, id, data, ['read("any")'], !!prev);
    const audit = scoreChangeAudit(prev ? { final_score: prev.final_score ?? null, confidence: Number(prev.confidence || 0), badge: prev.badge || "none" } : null, next, reason, actorId, detail);
    if (audit) await db.createDocument(T.audit, "unique()", { ...audit, subject_type: type }, reviewerPermissions(REVIEWER_TEAM_ID));
    return audit;
  }));
  const changes = results.filter(Boolean);
  return changes;
}

const DECISIONS = Object.freeze({ approve: ["approved", "approved"], reject: ["rejected", "rejected"], outlier: ["outlier", "outlier"], spam: ["spam", "spam_confirmed"] });

export async function moderate(deps, caller, body, now = new Date()) {
  if (!(await isReviewer(caller, deps.teams))) throw new HttpError(403, "Reviewers only");
  if (!has(DECISIONS, body.decision)) throw new HttpError(400, "Unknown decision");
  const pair = DECISIONS[body.decision];
  const [status, credEvent] = pair;
  const { db } = deps;
  const id = String(body.report_id || "");
  if (!/^[A-Za-z0-9_]{1,36}$/.test(id)) throw new HttpError(400, "report_id is required");
  const report = await getOrNull(db, T.reports, id);
  if (!report) throw new HttpError(404, "Report not found");
  if (report.reporter_id === caller.$id) throw new HttpError(403, "You cannot moderate your own report");
  if (report.status === status) throw new HttpError(409, `Report is already ${status}`);
  if (report.status === "spam") throw new HttpError(409, "Report belongs to a banned reporter");

  const cur = await loadCredibility(db, report.reporter_id);
  if (cur.banned && status !== "spam") throw new HttpError(409, "This reporter is banned; their reports stay hidden");
  // Credibility moves once per report (its first decision), or on a spam confirmation at any time,
  // so flipping a decision back and forth cannot farm credibility.
  const firstDecision = report.status === "pending";
  const applies = firstDecision || status === "spam";
  const next = applies ? nextCredibility({ credibility: cur.credibility, banned: cur.banned }, credEvent) : { credibility: cur.credibility, banned: cur.banned };
  const counters = {
    approved_count: Number(cur.row?.approved_count || 0) + (applies && status === "approved" ? 1 : 0),
    rejected_count: Number(cur.row?.rejected_count || 0) + (applies && status === "rejected" ? 1 : 0),
    spam_count: Number(cur.row?.spam_count || 0) + (status === "spam" ? 1 : 0),
  };
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : null;
  // Spam: ban first (idempotent) so a failed report update can be retried without leaving the reporter unbanned.
  if (status === "spam") await saveCredibility(db, report.reporter_id, cur, next, counters);
  await db.updateDocument(T.reports, id, {
    status, reviewer_id: caller.$id, reviewed_at: now.toISOString(), review_note: note,
    // Snapshot used by the score. Approval also lifts the snapshot to the reporter's new credibility.
    reporter_credibility: next.credibility,
  });
  if (status !== "spam") await saveCredibility(db, report.reporter_id, cur, next, counters);

  // Only subjects whose SCORED set changes need a recompute (approved/outlier in or out).
  const subjects = new Map();
  if (affects(report.status) || affects(status)) subjects.set(`${report.subject_type}|${report.subject_key}`, [report.subject_type, report.subject_key]);
  let moreSpam = false;
  if (status === "spam") {
    const swept = await sweepBatch(db, report.reporter_id, caller.$id, now, subjects);
    moreSpam = swept.more;
  }
  const { changes, pending_recompute } = await recomputeMany(deps, subjects, status === "spam" ? "credibility_change" : "moderation", caller.$id, `report ${id} → ${status}${note ? `: ${note}` : ""}`, now);
  return { report_id: id, status, credibility: next.credibility, banned: next.banned, score_changes: changes.length, pending_recompute, more_spam_reports: moreSpam, reporter_id: moreSpam ? report.reporter_id : undefined };
}

/** Hide (never delete) one bounded batch of a banned reporter's remaining reports. */
async function sweepBatch(db, reporterId, reviewerId, now, subjects) {
  const docs = (await db.listDocuments(T.reports, [q.equal("reporter_id", reporterId), q.equal("status", ["pending", "approved", "outlier", "rejected"]), q.limit(SPAM_BATCH)])).documents || [];
  for (let i = 0; i < docs.length; i += 10) {
    await Promise.all(docs.slice(i, i + 10).map((o) => {
      if (affects(o.status)) subjects.set(`${o.subject_type}|${o.subject_key}`, [o.subject_type, o.subject_key]);
      return db.updateDocument(T.reports, o.$id, { status: "spam", reviewer_id: reviewerId, reviewed_at: now.toISOString(), review_note: "reporter banned", reporter_credibility: 0 });
    }));
  }
  return { swept: docs.length, more: docs.length === SPAM_BATCH };
}

async function recomputeMany(deps, subjects, reason, actorId, detail, now) {
  const list = [...subjects.values()];
  const changes = [];
  for (const [type, key] of list.slice(0, MAX_RECOMPUTE_SUBJECTS)) changes.push(...(await recomputeSubject(deps, type, key, reason, actorId, detail, now)));
  // Anything left is returned so a reviewer can run recompute for it; nothing is silently dropped.
  return { changes, pending_recompute: list.slice(MAX_RECOMPUTE_SUBJECTS).map(([subject_type, subject_key]) => ({ subject_type, subject_key })) };
}

/** Continue hiding a BANNED reporter's reports, one bounded batch per call (reviewer). */
export async function sweepBanned(deps, caller, body, now = new Date()) {
  if (!(await isReviewer(caller, deps.teams))) throw new HttpError(403, "Reviewers only");
  const reporterId = String(body.reporter_id || "");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(reporterId)) throw new HttpError(400, "reporter_id is required");
  const cred = await loadCredibility(deps.db, reporterId);
  if (!cred.banned) throw new HttpError(409, "Reporter is not banned");
  const subjects = new Map();
  const swept = await sweepBatch(deps.db, reporterId, caller.$id, now, subjects);
  const { changes, pending_recompute } = await recomputeMany(deps, subjects, "credibility_change", caller.$id, `banned reporter sweep (${swept.swept})`, now);
  return { swept: swept.swept, more_spam_reports: swept.more, score_changes: changes.length, pending_recompute };
}

export async function recompute(deps, caller, body, now = new Date()) {
  if (!(await isReviewer(caller, deps.teams))) throw new HttpError(403, "Reviewers only");
  const { type, key } = requireSubject(body);
  const changes = await recomputeSubject(deps, type, key, "research_update", caller.$id, "manual recompute after research review", now);
  return { score_changes: changes.length };
}

/** The caller's own recent reports, reporter-safe fields only (never flags, priority, reviewer or notes). */
export async function myReports(deps, caller) {
  const r = await deps.db.listDocuments(T.reports, [q.equal("reporter_id", caller.$id), q.orderDesc("$createdAt"), q.limit(25)]);
  return { reports: (r.documents || []).map((d) => Object.fromEntries(REPORTER_SAFE_FIELDS.map((f) => [f, d[f] ?? null]))) };
}

export const ACTIONS = Object.freeze(Object.assign(Object.create(null), { submit_report: submitReport, my_reports: myReports, list_queue: listQueue, moderate, sweep_banned: sweepBanned, recompute }));
export const hasAction = (name) => has(ACTIONS, name);
