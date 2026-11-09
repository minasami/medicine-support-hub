/**
 * market-access — server-side policy for the services marketplace (Phase 1).
 * Mirrors apps/web/src/lib/marketplace/rules.ts (statuses, transitions, matching,
 * permission strings). scripts/tests/marketplace-service.test.mjs fails if they drift.
 *
 * Model: documentSecurity=true and ALL writes are server-only. No mkt_* collection grants
 * clients create/update/delete; providers, listings, requests, quotes, per-quote chat
 * messages, reports and demand signals are written ONLY by this function (server key).
 * Document ACLs are read-only, so clients can never set status, verified or suspended,
 * forge listings/reports/demand signals, or change another user's data.
 */
export const C = Object.freeze({
  providers: "mkt_providers",
  listings: "mkt_listings",
  requests: "mkt_requests",
  quotes: "mkt_quotes",
  messages: "mkt_messages",
  reports: "mkt_reports",
  demand: "mkt_demand_signals",
});
/**
 * Query helpers missing from the shared (byte-identical) rx-access.js `q`. Same wire format as the
 * official SDK's Query.contains: {"method":"contains","attribute":..,"values":[..]}. Per the Appwrite
 * docs, `contains` matches documents whose ARRAY attribute contains any of the given elements;
 * `equal` compares the whole attribute value and is not the documented array-membership query.
 */
export const mq = Object.freeze({
  contains: (attribute, value) => JSON.stringify({ method: "contains", attribute, values: Array.isArray(value) ? value : [value] }),
});
export const CATEGORY_IDS = Object.freeze(["home_nursing", "equipment_rental", "delivery_errands", "caregiving", "physio_home", "lab_home_collection"]);
export const ADMIN_LABELS = Object.freeze(["admin", "platform_admin", "super_admin"]);
export const ADMIN_TEAM_ID = process.env.MARKETPLACE_ADMIN_TEAM_ID || "marketplace_admins";
/** Role.label is alphanumeric. Underscore names in ADMIN_LABELS stay on isAdmin checks only. */
const LABEL_ID = /^[A-Za-z0-9]+$/;
const permissionLabels = (labels) => labels.filter((label) => LABEL_ID.test(label));

// ---- status machine (same table as rules.ts) ----
export const TRANSITIONS = Object.freeze({
  requested: { quoted: ["system", "provider"], cancelled: ["buyer", "admin"] },
  quoted: { quoted: ["system", "provider"], accepted: ["buyer"], requested: ["buyer", "system"], cancelled: ["buyer", "admin"] },
  accepted: { in_progress: ["provider"], cancelled: ["buyer", "provider", "admin"] },
  in_progress: { completed: ["provider", "buyer"], cancelled: ["admin"] },
  completed: {},
  cancelled: {},
});
export const canTransition = (from, to, actor) => (TRANSITIONS[from]?.[to] ?? []).includes(actor);
export function appendTimeline(timeline, to, by, at = new Date().toISOString()) {
  const from = timeline.length ? timeline[timeline.length - 1].status : null;
  if (from === null ? to !== "requested" : !canTransition(from, to, by)) throw new Error(`invalid transition ${from} -> ${to} by ${by}`);
  return [...timeline, { status: to, at, by }];
}
export function parseTimeline(s) {
  try {
    const v = JSON.parse(s || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// ---- matching (same as rules.ts) ----
export const normalizeArea = (a) =>
  String(a ?? "").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ");
export function providerMatches(p, r) {
  if (p.active === false || p.suspended) return false;
  if (!(p.categories || []).includes(r.category)) return false;
  const areas = (p.areas || []).map(normalizeArea);
  if (areas.includes("*")) return true;
  const city = normalizeArea(r.city);
  const area = normalizeArea(r.area);
  return (!!city && areas.includes(city)) || (!!area && areas.includes(area));
}

// ---- quotes ----
export function validateQuoteInput(q) {
  if (!Number.isFinite(q.price_egp) || q.price_egp <= 0 || q.price_egp > 1_000_000) return "price";
  if (!Number.isInteger(q.valid_hours) || q.valid_hours < 1 || q.valid_hours > 24 * 14) return "validity";
  if ((q.notes ?? "").length > 1000) return "notes";
  return null;
}
export const isQuoteValid = (q, now = new Date()) => q.status === "pending" && new Date(q.valid_until).getTime() > now.getTime();

// ---- demand signals: category + normalized city + UTC day only (no ids, no text) ----
export function buildDemandSignal(kind, category, city, at = new Date()) {
  return { kind, category: CATEGORY_IDS.includes(category) ? category : "uncategorized", area: normalizeArea(city).slice(0, 64), day: at.toISOString().slice(0, 10) };
}
export const REPORT_TARGETS = Object.freeze(["request", "provider", "listing", "message", "quote"]);

// ---- permissions (node-appwrite wire format) ----
const perm = (kind, r) => `${kind}("${r}")`;
const user = (id) => {
  if (!/^[A-Za-z0-9._-]{1,36}$/.test(String(id))) throw new Error("invalid user id");
  return `user:${id}`;
};
const adminRead = () => [
  ...permissionLabels(ADMIN_LABELS).map((l) => perm("read", `label:${l}`)),
  perm("read", `team:${ADMIN_TEAM_ID}`),
];
export const providerDocPermissions = () => [perm("read", "any")];
export const listingDocPermissions = () => [perm("read", "any")];
export const requestDocPermissions = () => [perm("read", "users")];
export const quoteDocPermissions = (buyerId, providerUserId) => [perm("read", user(buyerId)), perm("read", user(providerUserId)), ...adminRead()];
export const messageDocPermissions = quoteDocPermissions;
/** Report: the reporter can read their own report; admins (labels + team) can read all. */
export const reportDocPermissions = (reporterId) => [perm("read", user(reporterId)), ...adminRead()];
export const demandDocPermissions = () => adminRead();
/** Collection-level permissions: only harmless collections allow client create. */
export const COLLECTION_PERMISSIONS = Object.freeze({
  [C.providers]: [],
  [C.listings]: [],
  [C.requests]: [],
  [C.quotes]: [],
  [C.messages]: [],
  [C.reports]: [],
  [C.demand]: [],
});

// ---- identity ----
export async function isAdmin(account, teams) {
  const labels = Array.isArray(account?.labels) ? account.labels : [];
  if (labels.some((l) => ADMIN_LABELS.includes(l))) return true;
  try {
    return !!(teams && (await teams.isMember(ADMIN_TEAM_ID, account.$id)));
  } catch {
    return false;
  }
}
/** Actor on a request, derived from verified ids only. */
export function actorFor(callerId, req, admin) {
  if (callerId && callerId === req.buyer_id) return "buyer";
  if (callerId && req.accepted_provider_user_id && callerId === req.accepted_provider_user_id) return "provider";
  if (admin) return "admin";
  return null;
}
/** Chat is per quote: buyer <-> that quote's provider. After acceptance only the accepted quote's thread stays open. */
export function canMessageOnQuote(callerId, quote, req) {
  if (!callerId || (callerId !== quote.buyer_id && callerId !== quote.provider_user_id)) return false;
  if (req.status === "cancelled") return false;
  if (quote.status === "declined") return false;
  if (req.accepted_quote_id && req.accepted_quote_id !== quote.$id) return false;
  return true;
}
