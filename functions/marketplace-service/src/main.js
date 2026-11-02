/**
 * marketplace-service — the ONLY writer of marketplace providers, requests, quotes,
 * request status and chat messages (structure follows rx-order-service).
 * Caller identity comes from a verified session JWT; ids/roles in the body are ignored.
 *
 * POST { action: "upsert_provider", display_name, bio?, categories[], areas[], licence_number?, licence_declared, active }
 * POST { action: "create_request", category, description, city, area?, preferred_time? }
 * POST { action: "transition", request_id, to: "in_progress"|"completed"|"cancelled" }
 * POST { action: "submit_quote", request_id, price_egp, valid_hours, notes? }   (request -> quoted)
 * POST { action: "respond_quote", quote_id, decision: "accept"|"decline" }      (buyer only)
 * POST { action: "send_message", quote_id, message }                           (per-quote thread)
 * POST { action: "set_provider_flags", provider_id, verified?, suspended? }      (admin only)
 * POST { action: "save_listing", listing_id?, category, title, description?, price_from_egp?, active } (owner, active & not suspended)
 * POST { action: "delete_listing", listing_id }                                (owner)
 * POST { action: "create_report", target_type, target_id, reason }
 * Pushes are sent server-side (Appwrite Messaging); recipient ids are never returned.
 * Demand signals (request_created / no_match) are logged here, PII-free.
 */
import { DB, HttpError, extractJwt, q, restDeps, uniqueId } from "./rx-access.js";
import {
  C, CATEGORY_IDS, REPORT_TARGETS, mq, actorFor, buildDemandSignal, demandDocPermissions, listingDocPermissions, reportDocPermissions, appendTimeline, canMessageOnQuote, canTransition, isAdmin, isQuoteValid, messageDocPermissions,
  parseTimeline, providerDocPermissions, providerMatches, quoteDocPermissions, requestDocPermissions, validateQuoteInput,
} from "./market-access.js";

const MAX_MESSAGE = 2000;
const CLIENT_TRANSITIONS = new Set(["in_progress", "completed", "cancelled"]);

function json(res, status, body) {
  return res.json(body, status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST,OPTIONS",
    "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-jwt",
  });
}
function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body);
  } catch {
    return null;
  }
}
const str = (v, max = 256) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strList = (v, maxItems, maxLen) => (Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : []);

async function getOr404(db, col, id, what) {
  if (!id) throw new HttpError(400, `${what} is required`);
  try {
    return await db.getDocument(DB, col, id);
  } catch (e) {
    if (e.status === 404 || e.code === 404) throw new HttpError(404, `${what} not found`);
    throw e;
  }
}
async function providerOf(db, uid) {
  const r = await db.listDocuments(DB, C.providers, [q.equal("owner_id", uid), q.limit(1)]);
  return r.documents?.[0] || null;
}
/** Server-side push (Appwrite Messaging; only reaches users with registered push targets). Best effort; never returned to the client. */
async function push(deps, userIds, title, body, data) {
  const users = [...new Set((userIds || []).filter(Boolean))];
  if (!users.length || !deps.messaging) return;
  try {
    await deps.messaging.createPush(uniqueId(), title, body, users, data);
  } catch (e) {
    deps.log?.(`marketplace push: ${e.message || e}`);
  }
}
async function logDemand(db, kind, category, city) {
  try {
    await db.createDocument(DB, C.demand, uniqueId(), buildDemandSignal(kind, category, city), demandDocPermissions());
  } catch {
    /* best effort */
  }
}

async function writeStatus(db, req, to, by, extra = {}) {
  if (!canTransition(req.status, to, by)) throw new HttpError(409, `Not allowed: ${req.status} -> ${to}`);
  const timeline = appendTimeline(parseTimeline(req.timeline), to, by);
  return db.updateDocument(DB, C.requests, req.$id, { ...extra, status: to, timeline: JSON.stringify(timeline) });
}

export async function upsertProvider({ db }, caller, body) {
  const categories = strList(body.categories, 6, 40).filter((c) => CATEGORY_IDS.includes(c));
  const areas = strList(body.areas, 30, 64);
  const display_name = str(body.display_name, 120);
  if (!display_name || !categories.length || !areas.length) throw new HttpError(400, "Name, a category and an area are required");
  // verified / suspended are never taken from the body.
  const data = {
    display_name, bio: str(body.bio, 1000), categories, areas, licence_number: str(body.licence_number, 64),
    licence_declared: body.licence_declared === true, active: body.active !== false,
  };
  const existing = await providerOf(db, caller.$id);
  if (existing) return { provider_id: (await db.updateDocument(DB, C.providers, existing.$id, data)).$id };
  const doc = await db.createDocument(DB, C.providers, uniqueId(), { ...data, owner_id: caller.$id, verified: false, suspended: false }, providerDocPermissions());
  return { provider_id: doc.$id };
}

export async function createRequest(deps, caller, body) {
  const { db } = deps;
  const category = str(body.category, 40);
  if (!CATEGORY_IDS.includes(category)) throw new HttpError(400, "Unknown category");
  const description = str(body.description, 1000);
  const city = str(body.city, 64);
  if (description.length < 5 || !city) throw new HttpError(400, "Description and city are required");
  const timeline = appendTimeline([], "requested", "buyer");
  const doc = await db.createDocument(
    DB, C.requests, uniqueId(),
    { buyer_id: caller.$id, category, description, city, area: str(body.area, 64), preferred_time: str(body.preferred_time, 40), status: "requested", timeline: JSON.stringify(timeline) },
    requestDocPermissions(),
  );
  const providers = (await db.listDocuments(DB, C.providers, [mq.contains("categories", category), q.limit(100)])).documents || [];
  const matched = providers.filter((p) => p.owner_id !== caller.$id && providerMatches(p, doc));
  await logDemand(db, "request_created", category, city);
  if (!matched.length) await logDemand(db, "no_match", category, city);
  await push(deps, matched.slice(0, 50).map((p) => p.owner_id), "New service request", "A new request matches your services", { request_id: doc.$id });
  return { request_id: doc.$id, matched: matched.length };
}

export async function transition(deps, caller, body) {
  const { db, teams } = deps;
  const to = str(body.to, 20);
  if (!CLIENT_TRANSITIONS.has(to)) throw new HttpError(400, "Unsupported status");
  const req = await getOr404(db, C.requests, str(body.request_id, 64), "Request");
  const actor = actorFor(caller.$id, req, await isAdmin(caller, teams));
  if (!actor) throw new HttpError(403, "You are not part of this request");
  const doc = await writeStatus(db, req, to, actor);
  const other = actor === "buyer" ? req.accepted_provider_user_id : req.buyer_id;
  await push(deps, [other], "Request updated", "A service request status changed", { request_id: req.$id });
  return { status: doc.status };
}

export async function submitQuote(deps, caller, body) {
  const { db } = deps;
  const req = await getOr404(db, C.requests, str(body.request_id, 64), "Request");
  if (req.buyer_id === caller.$id) throw new HttpError(403, "You cannot quote on your own request");
  if (req.status !== "requested" && req.status !== "quoted") throw new HttpError(409, "This request is no longer open");
  const provider = await providerOf(db, caller.$id);
  if (!provider || !providerMatches(provider, req)) throw new HttpError(403, "Your provider profile does not cover this request");
  const input = { price_egp: Number(body.price_egp), valid_hours: Number(body.valid_hours), notes: str(body.notes, 1000) };
  const bad = validateQuoteInput(input);
  if (bad) throw new HttpError(400, `Invalid ${bad}`);
  // Filter on active statuses in the query itself so older declined quotes can never mask an active one.
  const dup = await db.listDocuments(DB, C.quotes, [
    q.equal("request_id", req.$id), q.equal("provider_user_id", caller.$id), q.equal("status", ["pending", "accepted"]), q.limit(25),
  ]);
  if ((dup.documents || []).length) throw new HttpError(409, "You already quoted on this request");
  const quote = await db.createDocument(
    DB, C.quotes, uniqueId(),
    {
      request_id: req.$id, provider_id: provider.$id, provider_user_id: caller.$id, buyer_id: req.buyer_id, price_egp: input.price_egp,
      notes: input.notes, valid_until: new Date(Date.now() + input.valid_hours * 3600_000).toISOString(), status: "pending",
    },
    quoteDocPermissions(req.buyer_id, caller.$id),
  );
  if (req.status === "requested") await writeStatus(db, req, "quoted", "system");
  await push(deps, [req.buyer_id], "New quote", "A provider sent you a quote", { request_id: req.$id });
  return { quote_id: quote.$id };
}

export async function respondQuote(deps, caller, body) {
  const { db } = deps;
  const decision = str(body.decision, 10);
  if (decision !== "accept" && decision !== "decline") throw new HttpError(400, "decision must be accept or decline");
  const quote = await getOr404(db, C.quotes, str(body.quote_id, 64), "Quote");
  const req = await getOr404(db, C.requests, quote.request_id, "Request");
  if (req.buyer_id !== caller.$id || quote.buyer_id !== caller.$id) throw new HttpError(403, "Only the requester can respond to quotes");
  if (quote.status !== "pending") throw new HttpError(409, "This quote is no longer pending");
  if (decision === "decline") {
    await db.updateDocument(DB, C.quotes, quote.$id, { status: "declined" });
    const others = (await db.listDocuments(DB, C.quotes, [q.equal("request_id", req.$id), q.equal("status", "pending"), q.limit(100)])).documents || [];
    if (req.status === "quoted" && !others.some((o) => o.$id !== quote.$id)) await writeStatus(db, req, "requested", "system");
    await push(deps, [quote.provider_user_id], "Quote declined", "A requester declined your quote", { request_id: req.$id });
    return { status: "declined" };
  }
  if (!isQuoteValid(quote)) throw new HttpError(409, "This quote has expired");
  if (!canTransition(req.status, "accepted", "buyer")) throw new HttpError(409, `Not allowed: ${req.status} -> accepted`);
  await db.updateDocument(DB, C.quotes, quote.$id, { status: "accepted" });
  const all = (await db.listDocuments(DB, C.quotes, [q.equal("request_id", req.$id), q.limit(100)])).documents || [];
  const autoDeclined = all.filter((o) => o.$id !== quote.$id && o.status === "pending");
  for (const o of autoDeclined) await db.updateDocument(DB, C.quotes, o.$id, { status: "declined" });
  await writeStatus(db, req, "accepted", "buyer", { accepted_quote_id: quote.$id, accepted_provider_user_id: quote.provider_user_id });
  await push(deps, [quote.provider_user_id], "Quote accepted", "A requester accepted your quote", { request_id: req.$id });
  await push(deps, autoDeclined.map((o) => o.provider_user_id), "Quote declined", "The requester chose another provider", { request_id: req.$id });
  return { status: "accepted" };
}

export async function sendMessage(deps, caller, body) {
  const { db } = deps;
  const quote = await getOr404(db, C.quotes, str(body.quote_id, 64), "Quote");
  const req = await getOr404(db, C.requests, quote.request_id, "Request");
  if (!canMessageOnQuote(caller.$id, quote, req)) throw new HttpError(403, "You cannot message on this quote");
  const message = str(body.message, MAX_MESSAGE);
  if (!message) throw new HttpError(400, "Message is empty");
  const doc = await db.createDocument(
    DB, C.messages, uniqueId(),
    { request_id: req.$id, quote_id: quote.$id, sender_id: caller.$id, message, timestamp: new Date().toISOString() },
    messageDocPermissions(quote.buyer_id, quote.provider_user_id),
  );
  const other = caller.$id === quote.buyer_id ? quote.provider_user_id : quote.buyer_id;
  await push(deps, [other], "New message", "You have a new message about a service request", { request_id: req.$id, quote_id: quote.$id });
  return { message_id: doc.$id };
}

export async function setProviderFlags({ db, teams }, caller, body) {
  if (!(await isAdmin(caller, teams))) throw new HttpError(403, "Admins only");
  const provider = await getOr404(db, C.providers, str(body.provider_id, 64), "Provider");
  const data = {};
  if (typeof body.verified === "boolean") data.verified = body.verified;
  if (typeof body.suspended === "boolean") data.suspended = body.suspended;
  if (!Object.keys(data).length) throw new HttpError(400, "Nothing to change");
  const doc = await db.updateDocument(DB, C.providers, provider.$id, data);
  return { provider_id: doc.$id, verified: doc.verified, suspended: doc.suspended };
}

// ---- listings: only the owner of an active, non-suspended provider profile ----
async function activeProviderOf(db, uid) {
  const provider = await providerOf(db, uid);
  if (!provider) throw new HttpError(403, "Create your provider profile first");
  if (provider.suspended) throw new HttpError(403, "Your provider profile is suspended");
  if (provider.active === false) throw new HttpError(403, "Your provider profile is inactive");
  return provider;
}
async function ownedListing(db, uid, id) {
  const listing = await getOr404(db, C.listings, str(id, 64), "Listing");
  if (listing.owner_id !== uid) throw new HttpError(403, "Not your listing");
  return listing;
}
function listingInput(body) {
  const category = str(body.category, 40);
  if (!CATEGORY_IDS.includes(category)) throw new HttpError(400, "Unknown category");
  const title = str(body.title, 120);
  if (!title) throw new HttpError(400, "Title is required");
  const price = body.price_from_egp == null || body.price_from_egp === "" ? null : Number(body.price_from_egp);
  if (price !== null && (!Number.isFinite(price) || price < 0 || price > 1_000_000)) throw new HttpError(400, "Invalid price");
  return { category, title, description: str(body.description, 1000), price_from_egp: price, active: body.active !== false };
}
export async function saveListing({ db }, caller, body) {
  const provider = await activeProviderOf(db, caller.$id);
  const data = listingInput(body);
  if (body.listing_id) {
    const listing = await ownedListing(db, caller.$id, body.listing_id);
    return { listing_id: (await db.updateDocument(DB, C.listings, listing.$id, data)).$id };
  }
  const doc = await db.createDocument(DB, C.listings, uniqueId(), { ...data, provider_id: provider.$id, owner_id: caller.$id }, listingDocPermissions());
  return { listing_id: doc.$id };
}
export async function deleteListing({ db }, caller, body) {
  const listing = await ownedListing(db, caller.$id, body.listing_id);
  await db.deleteDocument(DB, C.listings, listing.$id);
  return { listing_id: listing.$id };
}

// ---- reports ----
export async function createReport({ db }, caller, body) {
  const target_type = str(body.target_type, 20);
  if (!REPORT_TARGETS.includes(target_type)) throw new HttpError(400, "Unknown report target");
  const target_id = str(body.target_id, 64);
  const reason = str(body.reason, 500);
  if (!target_id || !reason) throw new HttpError(400, "A target and a reason are required");
  const doc = await db.createDocument(
    DB, C.reports, uniqueId(),
    { reporter_id: caller.$id, target_type, target_id, reason, status: "open" },
    reportDocPermissions(caller.$id),
  );
  return { report_id: doc.$id };
}

const ACTIONS = {
  save_listing: saveListing,
  delete_listing: deleteListing,
  create_report: createReport,
  upsert_provider: upsertProvider,
  create_request: createRequest,
  transition,
  submit_quote: submitQuote,
  respond_quote: respondQuote,
  send_message: sendMessage,
  set_provider_flags: setProviderFlags,
};

async function requireAccount(fetchAccount, headers, body) {
  const jwt = extractJwt(headers, body);
  let account = null;
  if (jwt) {
    try {
      account = await fetchAccount(jwt);
    } catch {
      account = null;
    }
  }
  if (!account || typeof account.$id !== "string" || !account.$id) throw new HttpError(401, "Sign in again to continue.");
  return account;
}

/** depsFactory(req) -> { db, teams, messaging?, fetchAccount } */
export function createHandler(depsFactory) {
  return async ({ req, res, log, error }) => {
    if (req.method === "OPTIONS") return json(res, 204, {});
    if (req.method !== "POST") return json(res, 405, { success: false, error: "Method not allowed" });
    const body = parseBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { success: false, error: "Invalid JSON body" });
    const deps = (typeof depsFactory === "function" ? depsFactory(req) : depsFactory) || null;
    if (!deps || !deps.db || !deps.teams || !deps.fetchAccount) return json(res, 500, { success: false, error: "Missing Appwrite credentials" });
    try {
      const caller = await requireAccount(deps.fetchAccount, req.headers, body);
      const fn = ACTIONS[body.action];
      if (!fn) return json(res, 400, { success: false, error: "Unknown action" });
      return json(res, 200, { success: true, ...(await fn({ ...deps, log: typeof log === "function" ? log : undefined }, caller, body)) });
    } catch (err) {
      if (err instanceof HttpError) return json(res, err.status, { success: false, error: err.message });
      error(`marketplace-service: ${err.message || err}`);
      return json(res, 500, { success: false, error: "Request failed" });
    }
  };
}

export default createHandler((req) => restDeps(process.env, req.headers || {}));
