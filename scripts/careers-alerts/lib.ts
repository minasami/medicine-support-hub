/**
 * Pure helpers for careers update alerts: diff two PROGRAMS lists and build a
 * short bilingual (EN/AR) summary. No I/O here so it is unit-testable.
 */

export type Bilingual = { en: string; ar: string };
export type ProgramLike = {
  id: string;
  name: string;
  category?: string;
  suits?: Bilingual;
  typicalWork?: Bilingual;
  payNotes?: Bilingual;
  egyptEligibility?: string;
  payoutMethods?: Bilingual;
  officialUrl?: string;
  referralUrl?: string;
  [k: string]: unknown;
};

/** Fields a visitor actually sees on /careers-ai. sources, allowedHosts and lastVerified are not. */
export const VISIBLE_FIELDS = [
  "name",
  "category",
  "suits",
  "typicalWork",
  "payNotes",
  "egyptEligibility",
  "payoutMethods",
  "officialUrl",
  "referralUrl",
] as const;
export type VisibleField = (typeof VISIBLE_FIELDS)[number];

export type ProgramsDiff = {
  added: ProgramLike[];
  removed: ProgramLike[];
  changed: { program: ProgramLike; fields: VisibleField[] }[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function diffPrograms(before: readonly ProgramLike[], after: readonly ProgramLike[]): ProgramsDiff {
  const old = new Map(before.map((p) => [p.id, p]));
  const now = new Set(after.map((p) => p.id));
  const diff: ProgramsDiff = { added: [], removed: [], changed: [] };
  for (const p of after) {
    const o = old.get(p.id);
    if (!o) {
      diff.added.push(p);
      continue;
    }
    const fields = VISIBLE_FIELDS.filter((f) => !same(o[f], p[f]));
    if (fields.length) diff.changed.push({ program: p, fields });
  }
  for (const p of before) if (!now.has(p.id)) diff.removed.push(p);
  return diff;
}

export function hasVisibleChanges(d: ProgramsDiff): boolean {
  return d.added.length + d.removed.length + d.changed.length > 0;
}

/** Fields worth telling users about. Wording-only edits (suits/typicalWork) are not "notable". */
export const NOTABLE_FIELDS: readonly VisibleField[] = ["payNotes", "egyptEligibility", "payoutMethods", "officialUrl", "referralUrl", "name", "category"];

/** Plain text only: strip control chars and angle brackets, collapse whitespace, cap length. */
export function plain(s: string, max = 80): string {
  const t = String(s).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export const CAREERS_ALERT_URL = "https://medicinesupport.app/careers-ai?utm_source=push&utm_campaign=careers-updates";
const ALLOWED_LINK_HOSTS = new Set(["medicinesupport.app"]);

/** Only https links to our own site may go into a push or email. */
export function assertAllowedLink(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:" || !ALLOWED_LINK_HOSTS.has(u.hostname) || !u.pathname.startsWith("/careers-ai")) {
    throw new Error(`link not allowed: ${u.origin}${u.pathname}`);
  }
  return u.toString();
}

export type Summary = { title: Bilingual; lines: Bilingual[]; url: string };

const MAX_NAMES = 3;
function names(list: ProgramLike[]): string {
  const shown = list.slice(0, MAX_NAMES).map((p) => plain(p.name, 40));
  return list.length > MAX_NAMES ? `${shown.join(", ")} +${list.length - MAX_NAMES}` : shown.join(", ");
}
function namesAr(list: ProgramLike[]): string {
  const shown = list.slice(0, MAX_NAMES).map((p) => plain(p.name, 40));
  return list.length > MAX_NAMES ? `${shown.join("، ")} و${list.length - MAX_NAMES} غيرها` : shown.join("، ");
}

/** Returns null when nothing a user would care about changed. */
export function buildSummary(d: ProgramsDiff): Summary | null {
  const notable = d.changed.filter((c) => c.fields.some((f) => NOTABLE_FIELDS.includes(f)));
  if (!d.added.length && !d.removed.length && !notable.length) return null;
  const lines: Bilingual[] = [];
  if (d.added.length)
    lines.push({
      en: `New: ${names(d.added)}`,
      ar: `جديد: ${namesAr(d.added)}`,
    });
  if (notable.length) {
    const pay = notable.filter((c) => c.fields.some((f) => f === "payNotes" || f === "payoutMethods")).map((c) => c.program);
    const other = notable.map((c) => c.program).filter((p) => !pay.includes(p));
    if (pay.length) lines.push({ en: `Pay or payout details updated: ${names(pay)}`, ar: `تحديث تفاصيل الأجر أو الدفع: ${namesAr(pay)}` });
    if (other.length) lines.push({ en: `Details updated: ${names(other)}`, ar: `تحديث التفاصيل: ${namesAr(other)}` });
  }
  if (d.removed.length) lines.push({ en: `No longer listed: ${names(d.removed)}`, ar: `لم تعد مدرجة: ${namesAr(d.removed)}` });
  return {
    title: d.added.length
      ? { en: "New medical AI & freelance opportunities", ar: "فرص جديدة في الذكاء الاصطناعي الطبي والعمل الحر" }
      : { en: "Careers opportunities updated", ar: "تحديث فرص العمل" },
    lines,
    url: assertAllowedLink(CAREERS_ALERT_URL),
  };
}

/** Push body: EN line(s), then AR, kept short for the notification shade. */
export function pushPayload(s: Summary, messageId: string) {
  const en = s.lines.map((l) => l.en).join(" · ");
  const ar = s.lines.map((l) => l.ar).join(" · ");
  return {
    messageId,
    title: `${s.title.en} | ${s.title.ar}`,
    body: plain(`${en}\n${ar}`, 230),
    topics: ["careers_updates"],
    data: { url: s.url },
    action: s.url,
  };
}

/** Email: escaped HTML with lang/dir per section, plus a disclosure line. */
export function emailPayload(s: Summary, messageId: string, users: string[]) {
  const li = (t: string) => `<li>${escapeHtml(t)}</li>`;
  const href = escapeHtml(s.url);
  const content = [
    `<div lang="en" dir="ltr"><h1>${escapeHtml(s.title.en)}</h1><ul>${s.lines.map((l) => li(l.en)).join("")}</ul>`,
    `<p><a href="${href}">See all opportunities</a></p>`,
    `<p><small>Some listings use referral links; we may earn a referral reward. You get this because you turned on careers updates. Turn it off on the careers page.</small></p></div>`,
    `<div lang="ar" dir="rtl"><h1>${escapeHtml(s.title.ar)}</h1><ul>${s.lines.map((l) => li(l.ar)).join("")}</ul>`,
    `<p><a href="${href}">عرض كل الفرص</a></p>`,
    `<p><small>بعض الروابط روابط إحالة وقد نحصل على مكافأة إحالة. تصلك هذه الرسالة لأنك فعّلت تحديثات الفرص، ويمكنك إيقافها من صفحة الفرص.</small></p></div>`,
  ].join("\n");
  return { messageId, subject: `${s.title.en} | ${s.title.ar}`, content, html: true, users };
}

export const THROTTLE_MS = 24 * 60 * 60 * 1000;
export function throttled(lastSentAt: string | null | undefined, now: Date): boolean {
  if (!lastSentAt) return false;
  const t = Date.parse(lastSentAt);
  return Number.isFinite(t) && now.getTime() - t < THROTTLE_MS;
}

/** Appwrite JSON query strings (1.5+). */
export function optinPageQueries(cursor: string | null, limit = 100): string[] {
  const q = [JSON.stringify({ method: "limit", values: [limit] }), JSON.stringify({ method: "select", values: ["user_id", "channel"] })];
  if (cursor) q.push(JSON.stringify({ method: "cursorAfter", values: [cursor] }));
  return q;
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
