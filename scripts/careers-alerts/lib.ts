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
export const CAREERS_EMAIL_URL = "https://medicinesupport.app/careers-ai?utm_source=email&utm_campaign=careers-updates";
export const SENDER_IDENTITY = "Medicine Support Hub (MedS Hub), Cairo, Egypt";
const ALLOWED_LINK_HOSTS = new Set(["medicinesupport.app"]);

/** Only https links to our own site may go into a push or email. */
export function assertAllowedLink(url: string): string {
  const u = new URL(url);
  if (u.protocol !== "https:" || !ALLOWED_LINK_HOSTS.has(u.hostname) || !(u.pathname === "/careers-ai" || u.pathname.startsWith("/careers-ai/"))) {
    throw new Error(`link not allowed: ${u.origin}${u.pathname}`);
  }
  return u.toString();
}

export type Summary = { title: Bilingual; lines: Bilingual[]; url: string; emailUrl: string };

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
      : { en: "Career opportunities updated", ar: "تحديث فرص العمل" },
    lines,
    url: assertAllowedLink(CAREERS_ALERT_URL),
    emailUrl: assertAllowedLink(CAREERS_EMAIL_URL),
  };
}

/** Unicode BiDi isolates: LRI…PDI for English, RLI…PDI for Arabic. */
export const isoLtr = (t: string) => `\u2066${t}\u2069`;
export const isoRtl = (t: string) => `\u2067${t}\u2069`;

/** Push body: EN on line 1, AR on line 2, each isolated, kept short for the notification shade. */
export function pushPayload(s: Summary, messageId: string) {
  const en = plain(s.lines.map((l) => l.en).join(" · "), 110);
  const ar = plain(s.lines.map((l) => l.ar).join(" · "), 110);
  return {
    messageId,
    title: `${isoLtr(s.title.en)} | ${isoRtl(s.title.ar)}`,
    body: `${isoLtr(en)}\n${isoRtl(ar)}`,
    topics: ["careers_updates"],
    data: { url: s.url },
    action: s.url,
  };
}

/** Email: escaped HTML with lang/dir per section, plus a disclosure line. */
export function emailPayload(s: Summary, messageId: string, users: string[]) {
  const li = (t: string) => `<li>${escapeHtml(t)}</li>`;
  const href = escapeHtml(s.emailUrl);
  const link = (t: string) => `<a href="${href}">${escapeHtml(t)}</a>`;
  const content = [
    `<div lang="en" dir="ltr"><h1>${escapeHtml(s.title.en)}</h1><ul>${s.lines.map((l) => li(l.en)).join("")}</ul>`,
    `<p><a href="${href}">See all opportunities</a></p>`,
    `<p><small>Some listings use referral links; we may earn a referral reward. You get this because you turned on careers updates. Turn it off on ${link("the careers page")}.<br>${escapeHtml(SENDER_IDENTITY)}</small></p></div>`,
    `<div lang="ar" dir="rtl"><h1>${escapeHtml(s.title.ar)}</h1><ul>${s.lines.map((l) => li(l.ar)).join("")}</ul>`,
    `<p><a href="${href}">عرض كل الفرص</a></p>`,
    `<p><small>بعض الروابط روابط إحالة وقد نحصل على مكافأة إحالة. تصلك هذه الرسالة لأنك فعّلت تحديثات الفرص، ويمكنك إيقافها من ${link("صفحة الفرص")}.<br><span dir="ltr">${escapeHtml(SENDER_IDENTITY)}</span></small></p></div>`,
  ].join("\n");
  return { messageId, subject: `${s.title.en} | ${s.title.ar}`, content, html: true, users };
}

export const THROTTLE_MS = 24 * 60 * 60 * 1000;
export function throttled(lastSentAt: string | null | undefined, now: Date): boolean {
  if (!lastSentAt) return false;
  const t = Date.parse(lastSentAt);
  return Number.isFinite(t) && now.getTime() - t < THROTTLE_MS;
}

/** Appwrite JSON query strings; identical to node-appwrite 30 Query.limit/select/cursorAfter output. */
export function optinPageQueries(cursor: string | null, limit = 100): string[] {
  const q = [JSON.stringify({ method: "limit", values: [limit] }), JSON.stringify({ method: "select", values: ["$id", "user_id", "channel"] })];
  if (cursor) q.push(JSON.stringify({ method: "cursorAfter", values: [cursor] }));
  return q;
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

/** Diff base: continue from the last successful send so throttled/skipped changes are not lost. */
export function chooseBase(markerAfter: string | undefined, fallback: string | undefined, isAncestor: (sha: string) => boolean): string | undefined {
  if (markerAfter && /^[0-9a-f]{7,40}$/.test(markerAfter) && isAncestor(markerAfter)) return markerAfter;
  return fallback;
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Read-only auth check: one page (limit 1) of the opt-in collection.
 * Returns only whether any opt-ins exist. Errors carry the HTTP status only (no body, no headers, no IDs).
 */
export async function authCheck(
  cfg: { endpoint: string; projectId: string; apiKey: string; db: string; collection: string },
  fetchFn: FetchLike,
): Promise<{ anyOptins: boolean }> {
  const url = new URL(`${cfg.endpoint.replace(/\/+$/, "")}/databases/${cfg.db}/collections/${cfg.collection}/documents`);
  url.searchParams.append("queries[]", JSON.stringify({ method: "limit", values: [1] }));
  url.searchParams.append("queries[]", JSON.stringify({ method: "select", values: ["$id"] }));
  let res;
  try {
    res = await fetchFn(url.toString(), { method: "GET", headers: { "x-appwrite-project": cfg.projectId, "x-appwrite-key": cfg.apiKey } });
  } catch {
    throw new Error("auth check failed: network error");
  }
  if (!res.ok) throw new Error(`auth check failed: HTTP ${res.status}`);
  const body = (await res.json()) as { total?: number; documents?: unknown[] };
  const anyOptins = typeof body.total === "number" ? body.total > 0 : (body.documents?.length ?? 0) > 0;
  return { anyOptins };
}
