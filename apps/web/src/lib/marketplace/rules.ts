/**
 * Pure, dependency-free rules for the services marketplace (Phase 1).
 * SERVICES ONLY — no medicine or product sales. No clinical advice.
 * Kept free of "@/..." imports so node --test can run it directly.
 */

export const MARKET_DB = "medicine_support_hub";
export const MARKET_COLLECTIONS = {
  providers: "mkt_providers",
  listings: "mkt_listings",
  requests: "mkt_requests",
  quotes: "mkt_quotes",
  messages: "mkt_messages",
  reports: "mkt_reports",
  demand: "mkt_demand_signals",
} as const;

export const SERVICE_CATEGORIES = [
  { id: "home_nursing", en: "Home nursing", ar: "تمريض منزلي" },
  { id: "equipment_rental", en: "Medical equipment rental", ar: "تأجير أجهزة طبية" },
  { id: "delivery_errands", en: "Delivery & errands", ar: "توصيل ومشاوير" },
  { id: "caregiving", en: "Caregiving / companion", ar: "رعاية ومرافقة" },
  { id: "physio_home", en: "Physiotherapy home visits", ar: "زيارات علاج طبيعي منزلية" },
  { id: "lab_home_collection", en: "Lab sample home collection", ar: "سحب عينات تحاليل من المنزل" },
] as const;
export type ServiceCategory = (typeof SERVICE_CATEGORIES)[number]["id"];
export const CATEGORY_IDS = SERVICE_CATEGORIES.map((c) => c.id) as ServiceCategory[];
export function isServiceCategory(x: unknown): x is ServiceCategory {
  return typeof x === "string" && (CATEGORY_IDS as string[]).includes(x);
}

// ---------- rule-based categorization (no LLM) ----------
const KEYWORDS: Record<ServiceCategory, string[]> = {
  home_nursing: ["nurse", "nursing", "injection", "wound", "dressing", "cannula", "ممرض", "تمريض", "حقن", "غيار", "جرح"],
  equipment_rental: ["rent", "rental", "wheelchair", "oxygen", "concentrator", "hospital bed", "walker", "تأجير", "ايجار", "إيجار", "كرسي متحرك", "اكسجين", "أكسجين", "سرير طبي"],
  delivery_errands: ["deliver", "delivery", "pickup", "pick up", "errand", "courier", "توصيل", "مشوار", "استلام", "مندوب"],
  caregiving: ["caregiver", "companion", "elderly", "sitter", "care for", "مرافق", "جليس", "رعاية", "مسن", "كبار السن"],
  physio_home: ["physio", "physiotherapy", "rehab", "therapy session", "علاج طبيعي", "تأهيل", "جلسة علاج"],
  lab_home_collection: ["lab", "blood test", "sample", "analysis", "تحليل", "تحاليل", "عينة", "سحب دم"],
};

/** Returns the best-scoring category by keyword hits, or null when nothing matches. */
export function categorizeRequest(text: string): ServiceCategory | null {
  const s = ` ${String(text || "").toLowerCase()} `;
  let best: ServiceCategory | null = null;
  let bestScore = 0;
  for (const id of CATEGORY_IDS) {
    const score = KEYWORDS[id].reduce((n, k) => (s.includes(k) ? n + 1 : n), 0);
    if (score > bestScore) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

// ---------- matching ----------
export function normalizeArea(a: string | null | undefined): string {
  return String(a ?? "")
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ");
}

export type MatchableProvider = {
  $id: string;
  categories: string[];
  areas: string[]; // city/area names; "*" = serves everywhere
  active?: boolean;
  suspended?: boolean;
  verified?: boolean;
};
export type MatchableRequest = { category: string; city: string; area?: string };

export function providerMatches(p: MatchableProvider, r: MatchableRequest): boolean {
  if (p.active === false || p.suspended) return false;
  if (!p.categories.includes(r.category)) return false;
  const areas = p.areas.map(normalizeArea);
  if (areas.includes("*")) return true;
  const city = normalizeArea(r.city);
  const area = normalizeArea(r.area);
  return (!!city && areas.includes(city)) || (!!area && areas.includes(area));
}

/** Matching providers, admin-verified first, then exact-area matches, then stable by id. */
export function matchProviders<P extends MatchableProvider>(providers: P[], r: MatchableRequest): P[] {
  const area = normalizeArea(r.area);
  const rank = (p: P) => (p.verified ? 0 : 2) + (area && p.areas.map(normalizeArea).includes(area) ? 0 : 1);
  return providers
    .filter((p) => providerMatches(p, r))
    .sort((a, b) => rank(a) - rank(b) || a.$id.localeCompare(b.$id));
}

// ---------- status machine ----------
export const REQUEST_STATUSES = ["requested", "quoted", "accepted", "in_progress", "completed", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type Actor = "buyer" | "provider" | "admin" | "system";

export const TRANSITIONS: Record<RequestStatus, Partial<Record<RequestStatus, Actor[]>>> = {
  requested: { quoted: ["system", "provider"], cancelled: ["buyer", "admin"] },
  quoted: { quoted: ["system", "provider"], accepted: ["buyer"], requested: ["buyer", "system"], cancelled: ["buyer", "admin"] },
  accepted: { in_progress: ["provider"], cancelled: ["buyer", "provider", "admin"] },
  in_progress: { completed: ["provider", "buyer"], cancelled: ["admin"] },
  completed: {},
  cancelled: {},
};

export function canTransition(from: RequestStatus, to: RequestStatus, actor: Actor): boolean {
  return (TRANSITIONS[from]?.[to] ?? []).includes(actor);
}
export function nextStatuses(from: RequestStatus, actor: Actor): RequestStatus[] {
  return (Object.keys(TRANSITIONS[from] ?? {}) as RequestStatus[]).filter((to) => canTransition(from, to, actor) && to !== from);
}
export function isTerminal(s: RequestStatus): boolean {
  return s === "completed" || s === "cancelled";
}
export type TimelineEntry = { status: RequestStatus; at: string; by: Actor };
export function appendTimeline(timeline: TimelineEntry[], to: RequestStatus, by: Actor, at = new Date().toISOString()): TimelineEntry[] {
  const from = timeline.length ? timeline[timeline.length - 1].status : null;
  if (from === null) {
    if (to !== "requested") throw new Error("timeline must start with requested");
  } else if (!canTransition(from, to, by)) {
    throw new Error(`invalid transition ${from} -> ${to} by ${by}`);
  }
  return [...timeline, { status: to, at, by }];
}

// ---------- quotes ----------
export type QuoteStatus = "pending" | "accepted" | "declined" | "expired" | "withdrawn";
export function isQuoteValid(q: { status: QuoteStatus; valid_until: string }, now = new Date()): boolean {
  return q.status === "pending" && new Date(q.valid_until).getTime() > now.getTime();
}
export function validateQuoteInput(q: { price_egp: number; valid_hours: number; notes?: string }): string | null {
  if (!Number.isFinite(q.price_egp) || q.price_egp <= 0 || q.price_egp > 1_000_000) return "price";
  if (!Number.isInteger(q.valid_hours) || q.valid_hours < 1 || q.valid_hours > 24 * 14) return "validity";
  if ((q.notes ?? "").length > 1000) return "notes";
  return null;
}

// ---------- document permissions (Appwrite permission strings) ----------
// Mirrors functions/marketplace-service/src/market-access.js (drift is tested).
// Providers, requests, quotes and messages are written ONLY by the marketplace-service
// function, so no client-side update permission exists on them (status/verified/suspended
// can never be written by a browser).
const perm = (kind: "read" | "update" | "delete", role: string) => `${kind}("${role}")`;
const user = (id: string) => {
  if (!/^[A-Za-z0-9._-]{1,36}$/.test(id)) throw new Error("invalid user id");
  return `user:${id}`;
};
export const ADMIN_LABELS = ["admin", "platform_admin", "super_admin"] as const;
/** Default must match MARKETPLACE_ADMIN_TEAM_ID in functions/marketplace-service. */
export const ADMIN_TEAM_ID = "marketplace_admins";
/** Role.label is alphanumeric. Underscore names in ADMIN_LABELS stay on isAdmin checks only. */
const LABEL_ID = /^[A-Za-z0-9]+$/;
const permissionLabels = (labels: readonly string[]) => labels.filter((label) => LABEL_ID.test(label));
const adminRead = () => [
  ...permissionLabels(ADMIN_LABELS).map((l) => perm("read", `label:${l}`)),
  perm("read", `team:${ADMIN_TEAM_ID}`),
];

/** Provider profile: public read only; writes go through marketplace-service. */
export function providerDocPermissions(): string[] {
  return [perm("read", "any")];
}
/** Listing: public read; owner edits go through marketplace-service (owner + active + not suspended). */
export function listingDocPermissions(): string[] {
  return [perm("read", "any")];
}
/** Request: signed-in users may read (providers see open requests; no contact details stored). Server-only writes. */
export function requestDocPermissions(): string[] {
  return [perm("read", "users")];
}
/** Quote: only the buyer and the quoting provider (and admins) can read. Server-only writes. */
export function quoteDocPermissions(buyerId: string, providerUserId: string): string[] {
  return [perm("read", user(buyerId)), perm("read", user(providerUserId)), ...adminRead()];
}
/** Chat message (per-quote thread): the two parties + admins; immutable. */
export const messageDocPermissions = quoteDocPermissions;
/** Report: the reporter and admins can read. Created by marketplace-service. */
export function reportDocPermissions(reporterId: string): string[] {
  return [perm("read", user(reporterId)), ...adminRead()];
}
/** Demand signal: admins only. Created by marketplace-service. */
export function demandDocPermissions(): string[] {
  return adminRead();
}
/** Collection-level permissions: no client creates at all; every write goes through marketplace-service. */
export const COLLECTION_PERMISSIONS: Record<string, string[]> = {
  mkt_providers: [],
  mkt_listings: [],
  mkt_requests: [],
  mkt_quotes: [],
  mkt_messages: [],
  mkt_reports: [],
  mkt_demand_signals: [],
};
export function isAdminLabels(labels: readonly string[] | undefined): boolean {
  return (labels ?? []).some((l) => (ADMIN_LABELS as readonly string[]).includes(l));
}

/** Who is acting on a request, derived from ids (never trust a client-provided role). */
export function actorFor(userId: string, req: { buyer_id: string; accepted_provider_user_id?: string | null }, isAdmin = false): Actor | null {
  if (userId && userId === req.buyer_id) return "buyer";
  if (userId && req.accepted_provider_user_id && userId === req.accepted_provider_user_id) return "provider";
  if (isAdmin) return "admin";
  return null;
}
/** Chat is per quote: buyer <-> that quote's provider. After acceptance only the accepted quote's thread stays open. */
export function canMessageOnQuote(
  userId: string,
  quote: { $id: string; buyer_id: string; provider_user_id: string; status?: string },
  req: { status: RequestStatus; accepted_quote_id?: string | null },
): boolean {
  if (!userId || (userId !== quote.buyer_id && userId !== quote.provider_user_id)) return false;
  if (req.status === "cancelled") return false;
  if (quote.status === "declined") return false;
  if (req.accepted_quote_id && req.accepted_quote_id !== quote.$id) return false;
  return true;
}

// ---------- demand signals (no PII) ----------
export type DemandSignal = { category: ServiceCategory | "uncategorized"; area: string; kind: "request_created" | "no_match" | "unquoted_24h"; day: string };
/** Builds an anonymous signal: only category, normalized city/area and the UTC day. No ids, no text. */
export function buildDemandSignal(kind: DemandSignal["kind"], category: string | null, city: string, at = new Date()): DemandSignal {
  return {
    kind,
    category: isServiceCategory(category) ? category : "uncategorized",
    area: normalizeArea(city).slice(0, 64),
    day: at.toISOString().slice(0, 10),
  };
}
export function aggregateDemand(signals: DemandSignal[]): Array<{ category: string; area: string; unmet: number; total: number }> {
  const m = new Map<string, { category: string; area: string; unmet: number; total: number }>();
  for (const s of signals) {
    const k = `${s.category}|${s.area}`;
    const row = m.get(k) ?? { category: s.category, area: s.area, unmet: 0, total: 0 };
    if (s.kind === "request_created") row.total++;
    else row.unmet++;
    m.set(k, row);
  }
  return [...m.values()].sort((a, b) => b.unmet - a.unmet || b.total - a.total);
}
