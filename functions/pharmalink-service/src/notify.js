/**
 * Pharmalink P2 notifications. Behind PHARMALINK_NOTIFICATIONS_ENABLED (default OFF): when off, nothing is sent.
 * Mailer helpers mirror scripts/careers-alerts/lib.ts (plain, escapeHtml, BiDi isolates, 24h throttle, link allowlist,
 * 100-user email batches). Copied, not imported, because Appwrite deploys each function directory on its own.
 *
 * All candidate-facing text is FIXED EN/AR templates. Nothing a recruiter types is ever put in a message.
 */
import { createHash } from "node:crypto";

export const CAREERS_TOPIC_ID = "careers_updates";
export const CAREERS_OPTIN_COLLECTION_ID = "careers_alert_optins";
export const JOBS_INTEREST = "jobs";
export const SENDER_IDENTITY = "Medicine Support Hub (MedS Hub), Cairo, Egypt";
export const THROTTLE_MS = 24 * 60 * 60 * 1000;
export const EMAIL_BATCH = 100;

export const notificationsEnabled = (env = process.env) => String(env.PHARMALINK_NOTIFICATIONS_ENABLED ?? "") === "true";

export function plain(s, max = 80) {
  const t = String(s ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const isoLtr = (t) => `\u2066${t}\u2069`;
export const isoRtl = (t) => `\u2067${t}\u2069`;
export function throttled(lastSentAt, now) {
  if (!lastSentAt) return false;
  const t = Date.parse(lastSentAt);
  return Number.isFinite(t) && now.getTime() - t < THROTTLE_MS;
}
export const chunk = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
/** Deterministic Appwrite-safe id (<= 36 chars) so the same event can never produce two messages. */
export const stableId = (prefix, ...parts) => `${prefix}${createHash("sha256").update(parts.join(":")).digest("hex")}`.slice(0, 36);

const ALLOWED_HOST = "medicinesupport.app";
const ALLOWED_PATHS = ["/careers", "/pharmalink"];
export function assertAllowedLink(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== ALLOWED_HOST || !ALLOWED_PATHS.some((p) => u.pathname === p || u.pathname.startsWith(`${p}/`))) {
    throw new Error(`link not allowed: ${u.origin}${u.pathname}`);
  }
  return u.toString();
}
// TODO(owner): candidate-facing routes are not built yet; these are the intended paths.
export const JOBS_URL = "https://medicinesupport.app/pharmalink/jobs";
export const APPLICATIONS_URL = "https://medicinesupport.app/pharmalink/applications";
export const RECRUITER_URL = "https://medicinesupport.app/pharmalink/recruiter";

/** Fixed EN/AR text per status. No placeholders for recruiter-provided text. */
export const STATUS_TEMPLATES = Object.freeze({
  reviewing: { en: "Your application is being reviewed.", ar: "طلبك قيد المراجعة." },
  shortlisted: { en: "Good news: you have been shortlisted.", ar: "خبر سار: تم إدراجك في القائمة المختصرة." },
  interview: { en: "You have been invited to an interview. Check your applications for details.", ar: "تمت دعوتك لمقابلة. راجع طلباتك لمعرفة التفاصيل." },
  accepted: { en: "Your application has been accepted.", ar: "تم قبول طلبك." },
  declined: { en: "The employer has decided not to move forward with your application.", ar: "قرر صاحب العمل عدم المتابعة في طلبك." },
  hired: { en: "Congratulations, you have been marked as hired. Please confirm in your applications.", ar: "تهانينا، تم تسجيلك كمعيَّن. يرجى التأكيد من صفحة طلباتك." },
});
const STATUS_TITLE = { en: "Application update", ar: "تحديث على طلبك" };

function bilingualPush(messageId, title, line, url, target) {
  return {
    messageId,
    title: `${isoLtr(title.en)} | ${isoRtl(title.ar)}`,
    body: `${isoLtr(plain(line.en, 110))}\n${isoRtl(plain(line.ar, 110))}`,
    data: { url: assertAllowedLink(url) },
    action: assertAllowedLink(url),
    ...target,
  };
}
const DETAILS_LINK = { en: "View details", ar: "عرض التفاصيل" };
const JOBS_LINK = { en: "View job posts", ar: "عرض إعلانات التوظيف" };
function bilingualEmail(messageId, title, lines, url, users, footer, linkText = DETAILS_LINK) {
  const href = escapeHtml(assertAllowedLink(url));
  const li = (t) => `<li>${escapeHtml(t)}</li>`;
  const content = [
    `<div lang="en" dir="ltr"><h1>${escapeHtml(title.en)}</h1><ul>${lines.map((l) => li(l.en)).join("")}</ul><p><a href="${href}">${escapeHtml(linkText.en)}</a></p><p><small>${escapeHtml(footer.en)}<br>${escapeHtml(SENDER_IDENTITY)}</small></p></div>`,
    `<div lang="ar" dir="rtl"><h1>${escapeHtml(title.ar)}</h1><ul>${lines.map((l) => li(l.ar)).join("")}</ul><p><a href="${href}">${escapeHtml(linkText.ar)}</a></p><p><small>${escapeHtml(footer.ar)}<br><span dir="ltr">${escapeHtml(SENDER_IDENTITY)}</span></small></p></div>`,
  ].join("\n");
  return { messageId, subject: `${title.en} | ${title.ar}`, content, html: true, users };
}

export function statusMessages(applicationId, status, userId) {
  const t = STATUS_TEMPLATES[status];
  if (!t) return null;
  const id = stableId("ps", applicationId, status);
  const footer = { en: "You get this because you applied for a job on Pharmalink.", ar: "تصلك هذه الرسالة لأنك تقدمت لوظيفة على فارمالينك." };
  return {
    key: id,
    push: bilingualPush(`${id.slice(0, 34)}-p`, STATUS_TITLE, t, APPLICATIONS_URL, { users: [userId] }),
    email: bilingualEmail(`${id.slice(0, 34)}-e`, STATUS_TITLE, [t], APPLICATIONS_URL, [userId], footer),
  };
}

/** Daily digest of newly published jobs. Job title / city come from DB fields and are plain()-ed and escaped. */
export function jobDigest(jobs, dayKey) {
  if (!jobs.length) return null;
  const shown = jobs.slice(0, 5).map((j) => ({ en: `${plain(j.title, 60)} — ${plain(j.company_name, 40)}${j.city ? `, ${plain(j.city, 30)}` : ""}`, ar: `${plain(j.title, 60)} — ${plain(j.company_name, 40)}${j.city ? `، ${plain(j.city, 30)}` : ""}` }));
  const more = jobs.length > 5 ? [{ en: `+${jobs.length - 5} more`, ar: `+${jobs.length - 5} أخرى` }] : [];
  const title = { en: `${jobs.length} new pharma job${jobs.length === 1 ? "" : "s"}`, ar: `${jobs.length} وظيفة جديدة في قطاع الدواء` };
  const id = stableId("pd", dayKey);
  const summary = { en: shown.map((s) => s.en).join(" · "), ar: shown.map((s) => s.ar).join(" · ") };
  const footer = { en: "You get this because you turned on job alerts. Turn them off on the careers page.", ar: "تصلك هذه الرسالة لأنك فعّلت تنبيهات الوظائف. يمكنك إيقافها من صفحة الفرص." };
  return {
    key: id,
    push: bilingualPush(`${id.slice(0, 34)}-p`, title, summary, JOBS_URL, { topics: [CAREERS_TOPIC_ID] }),
    emails: (users) => chunk(users, EMAIL_BATCH).map((b, i) => bilingualEmail(`${id.slice(0, 31)}-e${i}`, title, [...shown, ...more], JOBS_URL, b, footer, JOBS_LINK)),
  };
}

export const REMINDER_TEMPLATES = Object.freeze({
  closing_soon: { title: { en: "Job closing soon", ar: "وظيفة ستُغلق قريبًا" }, line: { en: "One of your job posts closes in 3 days or less. Review applicants or extend it.", ar: "إحدى وظائفك ستُغلق خلال 3 أيام أو أقل. راجع المتقدمين أو مدّد الإعلان." } },
  open_30_days: { title: { en: "Job open for 30+ days", ar: "وظيفة مفتوحة منذ أكثر من 30 يومًا" }, line: { en: "One of your job posts has been open for more than 30 days. Update its status or close it.", ar: "إحدى وظائفك مفتوحة منذ أكثر من 30 يومًا. حدّث حالتها أو أغلقها." } },
});
export function reminderMessages(kind, jobId, users) {
  const t = REMINDER_TEMPLATES[kind];
  const id = stableId("pr", kind, jobId);
  const footer = { en: "You get this because you are a recruiter on Pharmalink.", ar: "تصلك هذه الرسالة لأنك مسؤول توظيف على فارمالينك." };
  return { key: id, push: bilingualPush(`${id.slice(0, 34)}-p`, t.title, t.line, RECRUITER_URL, { users }), email: bilingualEmail(`${id.slice(0, 34)}-e`, t.title, [t.line], RECRUITER_URL, users, footer) };
}

/**
 * Claims a dedupe key in pl_notification_state (deterministic document id). Returns false if already claimed.
 * Claimed BEFORE sending, so a retry can never send twice ("at most one").
 */
export async function claim(db, DB, collection, key, data) {
  try {
    await db.createDocument(DB, collection, key, { ...data, claimed_at: new Date().toISOString() }, []);
    return true;
  } catch (e) {
    if (e.status === 409 || e.code === 409) return false;
    throw e;
  }
}

/** REST notifier (same endpoints as scripts/careers-alerts/send.ts). Only used when the flag is on and not dry-run. */
export function restNotifier(env = process.env) {
  const endpoint = (env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/+$/, "");
  const project = env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID;
  const key = env.APPWRITE_API_KEY;
  if (!endpoint || !project || !key) return null;
  const post = async (path, body) => {
    const res = await fetch(`${endpoint}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-appwrite-project": project, "x-appwrite-key": key }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`Appwrite POST ${path} -> ${res.status}`);
    return res.json();
  };
  return { push: (m) => post("/messaging/messages/push", m), email: (m) => post("/messaging/messages/email", m) };
}

// ---- P3: job suggestions and incomplete-profile reminders (fixed EN/AR text only) ----
const SUGGEST = { title: { en: "A new job may suit you", ar: "وظيفة جديدة قد تناسبك" }, line: { en: "A new job matches some of your profile details. Have a look and decide whether to apply.", ar: "وظيفة جديدة تتوافق مع بعض بيانات ملفك. اطّلع عليها وقرّر إن كنت تريد التقديم." } };
const PROFILE = { title: { en: "Complete your profile", ar: "أكمل ملفك الشخصي" }, line: { en: "Your Pharmalink profile is missing some details. Completing it helps employers understand your experience.", ar: "ينقص ملفك على فارمالينك بعض البيانات. إكماله يساعد أصحاب العمل على فهم خبرتك." } };
export const PROFILE_URL = "https://medicinesupport.app/pharmalink/profile";
/** At most one suggestion per candidate per day: the key does not include the job. */
export function suggestionMessages(userId, dayKey) {
  const id = stableId("pj", userId, dayKey);
  const footer = { en: "You get this because you are open to work on Pharmalink. Turn suggestions off in your profile.", ar: "تصلك هذه الرسالة لأنك متاح للعمل على فارمالينك. يمكنك إيقاف الاقتراحات من ملفك." };
  return { key: id, push: bilingualPush(`${id.slice(0, 34)}-p`, SUGGEST.title, SUGGEST.line, JOBS_URL, { users: [userId] }), email: bilingualEmail(`${id.slice(0, 34)}-e`, SUGGEST.title, [SUGGEST.line], JOBS_URL, [userId], footer, JOBS_LINK) };
}
const PROFILE_LINK = { en: "Complete profile", ar: "أكمل ملفك" };
export function profileReminderMessages(userId, weekKey) {
  const id = stableId("pi", userId, weekKey);
  const footer = { en: "You get this because you have a Pharmalink profile. We send at most 3 of these reminders.", ar: "تصلك هذه الرسالة لأن لديك ملفًا على فارمالينك. نرسل 3 تذكيرات كحد أقصى." };
  return { key: id, push: bilingualPush(`${id.slice(0, 34)}-p`, PROFILE.title, PROFILE.line, PROFILE_URL, { users: [userId] }), email: bilingualEmail(`${id.slice(0, 34)}-e`, PROFILE.title, [PROFILE.line], PROFILE_URL, [userId], footer, PROFILE_LINK) };
}
