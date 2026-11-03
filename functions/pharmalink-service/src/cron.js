/**
 * Pharmalink P2 daily jobs (run by the `pharmalink-cron` Appwrite function, schedule "0 6 * * *" = 08:00 Cairo).
 *  1. expire: published jobs past closes_at -> "expired" (+ audit). Idempotent.
 *  2. remind: recruiter reminder 3 days before closes_at, and once a job has been open > 30 days. At most one of each per job.
 *  3. digest: one daily new-jobs alert: push to careers_updates + email to opt-ins with the "jobs" interest.
 *     At most one per calendar day (UTC) via the claimed key stableId("pd", day); covers every job published
 *     since the last successful digest, so a skipped or failed day loses nothing.
 * Dry run is the default (PHARMALINK_CRON_DRY_RUN !== "false"): nothing is written or sent; the plan is returned.
 * Messages are only sent when PHARMALINK_NOTIFICATIONS_ENABLED === "true" (default off). Expiry still runs when not dry-run.
 */
import { DB, q as baseQ, uniqueId } from "./rx-access.js";
import { C } from "./pl-access.js";
import { CAREERS_OPTIN_COLLECTION_ID, JOBS_INTEREST, claim, jobDigest, profileReminderMessages, reminderMessages } from "./notify.js";
import { PROFILE_REMINDER_MAX, profileCompleteness } from "./p3.js";
import { runP4Cron } from "./p4.js";

export const CLOSING_SOON_DAYS = 3;
export const STALE_OPEN_DAYS = 30;
const DAY = 86_400_000;
const q = {
  ...baseQ,
  contains: (attribute, values) => JSON.stringify({ method: "contains", attribute, values }),
  cursorAfter: (id) => JSON.stringify({ method: "cursorAfter", values: [id] }),
};
const PAGE = 100;

async function listAll(db, col, queries) {
  const out = [];
  let cursor = null;
  for (let i = 0; i < 100; i++) {
    const page = (await db.listDocuments(DB, col, [...queries, q.limit(PAGE), ...(cursor ? [q.cursorAfter(cursor)] : [])])).documents || [];
    out.push(...page);
    if (page.length < PAGE) break;
    cursor = page[page.length - 1].$id;
  }
  return out;
}
const audit = (db, action, job) =>
  db.createDocument(DB, C.audit, uniqueId(), { actor_id: "system:pharmalink-cron", action, target_type: "job", target_id: job.$id, company_id: job.company_id, detail: JSON.stringify({ closes_at: job.closes_at }), at: new Date().toISOString() }, []);

export async function runCron({ db, notifier }, { now = new Date(), dryRun = true, notify = false, p3 = false, p4 = false } = {}) {
  const report = { dryRun, notify, expired: [], reminders: [], digest: null, profileReminders: [], p4: null };
  // Held jobs (P3 spam/duplicate flags) are skipped until an admin releases them.
  const published = (await listAll(db, C.jobs, [q.equal("status", "published")])).filter((j) => !j.held);

  // 1) expiry — re-reads status, so a second run finds nothing to do.
  const live = [];
  for (const job of published) {
    if (job.closes_at && Date.parse(job.closes_at) <= now.getTime()) {
      report.expired.push(job.$id);
      if (!dryRun) {
        await db.updateDocument(DB, C.jobs, job.$id, { status: "expired" });
        await audit(db, "job.expire", job);
      }
    } else live.push(job);
  }

  // 2) reminders
  const send = notify && !dryRun && notifier;
  for (const job of live) {
    const kinds = [];
    const closes = job.closes_at ? Date.parse(job.closes_at) : NaN;
    if (Number.isFinite(closes) && closes - now.getTime() <= CLOSING_SOON_DAYS * DAY) kinds.push("closing_soon");
    const opened = Date.parse(job.published_at || job.$createdAt || "");
    if (Number.isFinite(opened) && now.getTime() - opened > STALE_OPEN_DAYS * DAY) kinds.push("open_30_days");
    if (!kinds.length) continue;
    const recruiters = [...new Set((await listAll(db, C.recruiters, [q.equal("company_id", job.company_id), q.equal("status", "active")])).map((r) => r.user_id).filter(Boolean))];
    if (!recruiters.length) continue;
    for (const kind of kinds) {
      const m = reminderMessages(kind, job.$id, recruiters);
      if (!send) { report.reminders.push({ job_id: job.$id, kind, status: "planned" }); continue; }
      if (!(await claim(db, DB, C.notifications, m.key, { kind: `reminder.${kind}`, ref_id: job.$id, detail: "" }))) { report.reminders.push({ job_id: job.$id, kind, status: "duplicate" }); continue; }
      await notifier.push(m.push);
      await notifier.email(m.email);
      report.reminders.push({ job_id: job.$id, kind, status: "sent" });
    }
  }

  // 3) daily digest of jobs published since the last successful digest (first run: last 24h)
  const state = await db.getDocument(DB, C.notifications, "digest_last").catch(() => null);
  const since = state?.claimed_at || new Date(now.getTime() - DAY).toISOString();
  const pubAt = (j) => j.published_at || j.$createdAt || "";
  const fresh = live.filter((j) => pubAt(j) > since && pubAt(j) <= now.toISOString()).sort((a, b) => String(pubAt(b)).localeCompare(String(pubAt(a))));
  const dayKey = now.toISOString().slice(0, 10);
  const digest = jobDigest(fresh, dayKey);
  if (digest) {
    const optins = await listAll(db, CAREERS_OPTIN_COLLECTION_ID, [q.equal("channel", "account"), q.contains("interests", [JOBS_INTEREST])]);
    // Opt-out respected: a deleted opt-in is gone, and only opt-ins that carry the "jobs" interest are mailed.
    const users = [...new Set(optins.filter((o) => Array.isArray(o.interests) && o.interests.includes(JOBS_INTEREST)).map((o) => o.user_id))];
    const emails = digest.emails(users);
    report.digest = { jobs: fresh.length, recipients: users.length, emailBatches: emails.length, status: "planned" };
    if (send) {
      if (!(await claim(db, DB, C.notifications, digest.key, { kind: "digest", ref_id: dayKey, detail: String(fresh.length) }))) report.digest.status = "duplicate";
      else {
        await notifier.push(digest.push);
        for (const e of emails) await notifier.email(e);
        const stamp = { kind: "digest_last", ref_id: dayKey, detail: "", claimed_at: now.toISOString() };
        if (state) await db.updateDocument(DB, C.notifications, "digest_last", stamp);
        else await db.createDocument(DB, C.notifications, "digest_last", stamp, []);
        report.digest.status = "sent";
      }
    }
  }
  // 4) P3: incomplete-profile reminders, at most one per ISO-ish week (7-day bucket) and at most 3 ever.
  if (p3) {
    const week = `w${Math.floor(now.getTime() / (7 * DAY))}`;
    for (const p of await listAll(db, C.profiles, [])) {
      if (profileCompleteness(p).complete) continue;
      const sentBefore = (await listAll(db, C.notifications, [q.equal("kind", "profile_reminder"), q.equal("ref_id", p.user_id)])).length;
      if (sentBefore >= PROFILE_REMINDER_MAX) { report.profileReminders.push({ user_id: p.user_id, status: "max_reached" }); continue; }
      const m = profileReminderMessages(p.user_id, week);
      if (!send) { report.profileReminders.push({ user_id: p.user_id, status: "planned" }); continue; }
      if (!(await claim(db, DB, C.notifications, m.key, { kind: "profile_reminder", ref_id: p.user_id, detail: week }))) { report.profileReminders.push({ user_id: p.user_id, status: "duplicate" }); continue; }
      await notifier.push(m.push);
      await notifier.email(m.email);
      report.profileReminders.push({ user_id: p.user_id, status: "sent" });
    }
  }
  // 5) P4 (PHARMALINK_P4_ENABLED): saved-search alerts, SLA nudges, weekly digests. Same dry-run/notify gates.
  if (p4) report.p4 = await runP4Cron({ db, notifier, listAll }, { now, dryRun, send });
  return report;
}
