/**
 * Pharmalink P4: saved searches + alerts, SLA nudges, weekly digests.
 * Everything is OFF unless PHARMALINK_P4_ENABLED === "true".
 * Rules: nothing here ranks, scores, reorders or changes an application; it only counts and reminds.
 * Payments are not part of P4, and nothing here writes pl_recruiters.
 */
import { DB, q, uniqueId } from "./rx-access.js";
import { C, EMPLOYMENT_TYPES, FINAL_STATUSES, WORKPLACE_TYPES, APPLICATION_STATUSES, auditDocPermissions } from "./pl-access.js";
import { candidateDigestMessages, claim, employerDigestMessages, stableId, savedSearchMessages, slaNudgeMessages } from "./notify.js";

export const p4Enabled = (env = process.env) => String(env.PHARMALINK_P4_ENABLED ?? "") === "true";
export const SLA_NUDGE_DAYS = 7;
export const SLA_ADMIN_DAYS = 14;
export const MAX_SAVED_SEARCHES = 10;
const DAY = 86_400_000;
export const OPEN_STATUSES = Object.freeze(APPLICATION_STATUSES.filter((s) => !FINAL_STATUSES.includes(s)));
export const weekKey = (now) => `w${Math.floor(now.getTime() / (7 * DAY))}`;

const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
/** Saved-search filters use public job fields only (never fit, points, profile or applicant data). */
export function normalizeSavedSearch(body = {}) {
  const keywords = [...new Set((Array.isArray(body.keywords) ? body.keywords : []).map((k) => clean(k, 48).toLowerCase()).filter(Boolean))].slice(0, 5);
  const out = {
    name: clean(body.name, 80) || "Saved search",
    keywords,
    city: clean(body.city, 64),
    employment_type: EMPLOYMENT_TYPES.includes(body.employment_type) ? body.employment_type : "",
    workplace_type: WORKPLACE_TYPES.includes(body.workplace_type) ? body.workplace_type : "",
    // Explicit opt-in: alerts are off unless the candidate turns them on.
    alerts: body.alerts === true,
  };
  if (!out.keywords.length && !out.city && !out.employment_type && !out.workplace_type) return null;
  return out;
}
/** Yes/no filter match on public job fields. No score; every matching job counts the same. */
export function savedSearchMatches(job, s) {
  if (!job || job.status !== "published" || job.held) return false;
  if (s.employment_type && job.employment_type !== s.employment_type) return false;
  if (s.workplace_type && job.workplace_type !== s.workplace_type) return false;
  if (s.city && String(job.city || "").toLowerCase() !== s.city.toLowerCase() && job.workplace_type !== "remote") return false;
  if (s.keywords?.length) {
    const hay = [job.title, ...(job.skills || [])].join(" ").toLowerCase();
    if (!s.keywords.some((k) => hay.includes(k))) return false;
  }
  return true;
}
/** Last status change: status_changed_at (written by P4) else applied_at else $createdAt. */
export const lastStatusChange = (a) => Date.parse(a.status_changed_at || a.applied_at || a.$createdAt || "");

/** P4 cron sections. `send` is the shared gate (notify && !dryRun && notifier). */
export async function runP4Cron({ db, notifier, listAll }, { now, dryRun, send }) {
  const report = { savedSearchAlerts: [], slaNudges: [], slaAdmin: [], weeklyDigest: [] };
  const day = now.toISOString().slice(0, 10);
  const week = weekKey(now);
  const optedOut = async (uid) => {
    const p = (await db.listDocuments(DB, C.profiles, [q.equal("user_id", uid), q.limit(1)])).documents?.[0];
    return !!p && p.status_alerts === false;
  };
  const deliver = async (m, kind, ref, rep, row) => {
    if (!send) return rep.push({ ...row, status: "planned" });
    if (!(await claim(db, DB, C.notifications, m.key, { kind, ref_id: ref, detail: "" }))) return rep.push({ ...row, status: "duplicate" });
    await notifier.push(m.push);
    if (m.email) await notifier.email(m.email);
    rep.push({ ...row, status: "sent" });
  };

  // 1) saved-search alerts: jobs published since the last run (first run: last 24h).
  const state = await db.getDocument(DB, C.notifications, "saved_search_last").catch(() => null);
  const since = state?.claimed_at || new Date(now.getTime() - DAY).toISOString();
  const pubAt = (j) => j.published_at || j.$createdAt || "";
  const fresh = (await listAll(db, C.jobs, [q.equal("status", "published")])).filter((j) => !j.held && pubAt(j) > since && pubAt(j) <= now.toISOString());
  if (fresh.length) {
    const perUser = new Map();
    for (const s of await listAll(db, C.savedSearches, [q.equal("alerts", true), q.equal("status", "active")])) {
      const n = fresh.filter((j) => savedSearchMatches(j, s)).length;
      if (n) perUser.set(s.user_id, new Set([...(perUser.get(s.user_id) || []), ...fresh.filter((j) => savedSearchMatches(j, s)).map((j) => j.$id)]));
    }
    for (const [uid, jobs] of perUser) {
      if (await optedOut(uid)) { report.savedSearchAlerts.push({ user_id: uid, status: "opted_out" }); continue; }
      await deliver(savedSearchMessages(uid, jobs.size, day), "saved_search_alert", uid, report.savedSearchAlerts, { user_id: uid, jobs: jobs.size });
    }
  }
  if (send) {
    const stamp = { kind: "saved_search_last", ref_id: day, detail: "", claimed_at: now.toISOString() };
    if (state) await db.updateDocument(DB, C.notifications, "saved_search_last", stamp);
    else await db.createDocument(DB, C.notifications, "saved_search_last", stamp, []);
  }

  // 2) SLA: open applications with no status update for 7+ days -> recruiter nudge; 14+ days -> admin review item.
  const open = [];
  for (const st of OPEN_STATUSES) open.push(...(await listAll(db, C.applications, [q.equal("status", st)])).filter((a) => !a.held));
  const age = (a) => (now.getTime() - lastStatusChange(a)) / DAY;
  const staleByCompany = new Map();
  for (const a of open) if (age(a) >= SLA_NUDGE_DAYS) staleByCompany.set(a.company_id, [...(staleByCompany.get(a.company_id) || []), a]);
  const recruitersOf = async (cid) => [...new Set((await listAll(db, C.recruiters, [q.equal("company_id", cid), q.equal("status", "active")])).map((r) => r.user_id).filter(Boolean))];
  for (const [cid, apps] of staleByCompany) {
    const users = await recruitersOf(cid);
    if (!users.length) continue;
    await deliver(slaNudgeMessages(cid, users, apps.length, SLA_NUDGE_DAYS, week), "sla_nudge", cid, report.slaNudges, { company_id: cid, applications: apps.length });
    for (const a of apps.filter((x) => age(x) >= SLA_ADMIN_DAYS)) {
      // Admin alert = an in-app review item (no message). One per application per status.
      const row = { application_id: a.$id, company_id: cid };
      if (dryRun) { report.slaAdmin.push({ ...row, status: "planned" }); continue; }
      if (!(await claim(db, DB, C.notifications, stableId("pq", a.$id, a.status), { kind: "sla_admin", ref_id: a.$id, detail: a.status }))) { report.slaAdmin.push({ ...row, status: "duplicate" }); continue; }
      await db.createDocument(DB, C.reviewItems, uniqueId(), { kind: "sla", subject_id: cid, ref_id: a.$id, payload: JSON.stringify({ status: a.status, days_without_update: Math.floor(age(a)) }), result: "", status: "pending", reviewed_by: "", created_at: now.toISOString() }, auditDocPermissions());
      report.slaAdmin.push({ ...row, status: "created" });
    }
  }

  // 3) weekly digest (one per recipient per 7-day bucket, claimed in pl_notification_state).
  const weekAgo = new Date(now.getTime() - 7 * DAY).toISOString();
  const recent = (await listAll(db, C.applications, [q.greaterThan("applied_at", weekAgo)])).filter((a) => !a.held);
  const byCompany = new Map();
  const touch = (cid) => byCompany.get(cid) || byCompany.set(cid, { received: 0, awaiting: 0, inProgress: 0 }).get(cid);
  for (const a of recent) touch(a.company_id).received++;
  for (const a of open) { const c = touch(a.company_id); if (a.status === "submitted") c.awaiting++; else c.inProgress++; }
  for (const [cid, counts] of byCompany) {
    const users = await recruitersOf(cid);
    if (!users.length) continue;
    await deliver(employerDigestMessages(cid, users, counts, week), "weekly_digest_employer", cid, report.weeklyDigest, { kind: "employer", company_id: cid, ...counts });
  }
  // Candidates: only those with a status change in the last 7 days (no scan of users or profiles).
  const byCandidate = new Map();
  for (const a of await listAll(db, C.applications, [q.greaterThan("status_changed_at", weekAgo)])) {
    const c = byCandidate.get(a.applicant_id) || byCandidate.set(a.applicant_id, { updated: 0, open: 0 }).get(a.applicant_id);
    c.updated++;
  }
  for (const a of open) if (byCandidate.has(a.applicant_id)) byCandidate.get(a.applicant_id).open++;
  for (const [uid, counts] of byCandidate) {
    if (!counts.updated) continue;
    if (await optedOut(uid)) { report.weeklyDigest.push({ kind: "candidate", user_id: uid, status: "opted_out" }); continue; }
    await deliver(candidateDigestMessages(uid, counts, week), "weekly_digest_candidate", uid, report.weeklyDigest, { kind: "candidate", user_id: uid, ...counts });
  }
  return report;
}
