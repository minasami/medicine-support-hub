/**
 * Appwrite data access for the services marketplace (Phase 1, behind VITE_MARKETPLACE_ENABLED).
 * Collections are defined in scripts/provision-marketplace-collections.mjs — NOT created live yet.
 */
import { ExecutionMethod, ID, Query } from "appwrite";
import { account, client, databases, functions } from "@/lib/appwrite";
import {
  MARKET_COLLECTIONS as C,
  MARKET_DB as DB,
  appendTimeline,
  buildDemandSignal,
  canTransition,
  matchProviders,
  messageDocPermissions,
  providerDocPermissions,
  quoteDocPermissions,
  reportDocPermissions,
  requestDocPermissions,
  type Actor,
  type DemandSignal,
  type QuoteStatus,
  type RequestStatus,
  type ServiceCategory,
  type TimelineEntry,
} from "./rules";

export type ProviderDoc = {
  $id: string;
  owner_id: string;
  display_name: string;
  bio?: string;
  phone_public?: string;
  categories: string[];
  areas: string[];
  licence_number?: string; // self-declared
  licence_declared: boolean;
  verified: boolean; // admin-only flag
  active: boolean;
  suspended?: boolean;
};
export type ListingDoc = {
  $id: string;
  provider_id: string;
  owner_id: string;
  category: ServiceCategory;
  title: string;
  description?: string;
  price_from_egp?: number;
  active: boolean;
};
export type RequestDoc = {
  $id: string;
  $createdAt?: string;
  buyer_id: string;
  category: ServiceCategory;
  description: string;
  city: string;
  area?: string;
  preferred_time?: string;
  status: RequestStatus;
  timeline: string; // JSON TimelineEntry[]
  accepted_quote_id?: string | null;
  accepted_provider_user_id?: string | null;
};
export type QuoteDoc = {
  $id: string;
  request_id: string;
  provider_id: string;
  provider_user_id: string;
  buyer_id: string;
  price_egp: number;
  notes?: string;
  valid_until: string;
  status: QuoteStatus;
};
export type MessageDoc = { $id: string; request_id: string; sender_id: string; message: string; timestamp: string };

export const parseTimeline = (r: Pick<RequestDoc, "timeline">): TimelineEntry[] => {
  try {
    return JSON.parse(r.timeline || "[]");
  } catch {
    return [];
  }
};

export async function me() {
  const u = await account.get();
  return { id: u.$id, isAdmin: (u.labels ?? []).includes("admin") };
}

/** Best-effort push through the existing sendPush function; it only reaches users who opted in (registered tokens). */
export async function notify(userId: string, title: string, body: string) {
  try {
    await functions.createExecution("sendPush", JSON.stringify({ user_id: userId, title, body }), true, "/", ExecutionMethod.POST);
  } catch {
    /* optional */
  }
}

/** Anonymous demand signal (category, normalized city, day). Never includes ids or free text. */
export async function logDemand(kind: DemandSignal["kind"], category: string | null, city: string) {
  const s = buildDemandSignal(kind, category, city);
  try {
    await databases.createDocument(DB, C.demand, ID.unique(), s, []);
  } catch {
    /* best effort */
  }
}

// ---- providers & listings ----
export async function myProvider(uid: string) {
  const r = await databases.listDocuments(DB, C.providers, [Query.equal("owner_id", uid), Query.limit(1)]);
  return (r.documents[0] as unknown as ProviderDoc) ?? null;
}
export async function saveProvider(uid: string, data: Omit<ProviderDoc, "$id" | "owner_id" | "verified" | "suspended">, existingId?: string) {
  if (existingId) return databases.updateDocument(DB, C.providers, existingId, data);
  return databases.createDocument(DB, C.providers, ID.unique(), { ...data, owner_id: uid, verified: false }, providerDocPermissions(uid));
}
export async function listListings(providerId?: string) {
  const q = [Query.limit(100), ...(providerId ? [Query.equal("provider_id", providerId)] : [Query.equal("active", true)])];
  return (await databases.listDocuments(DB, C.listings, q)).documents as unknown as ListingDoc[];
}
export async function saveListing(uid: string, providerId: string, data: Omit<ListingDoc, "$id" | "provider_id" | "owner_id">, id?: string) {
  if (id) return databases.updateDocument(DB, C.listings, id, data);
  return databases.createDocument(DB, C.listings, ID.unique(), { ...data, provider_id: providerId, owner_id: uid }, providerDocPermissions(uid));
}
export const deleteListing = (id: string) => databases.deleteDocument(DB, C.listings, id);
export async function setProviderVerified(id: string, verified: boolean) {
  return databases.updateDocument(DB, C.providers, id, { verified });
}

// ---- requests ----
export async function createRequest(uid: string, input: { category: ServiceCategory; description: string; city: string; area?: string; preferred_time?: string }) {
  const timeline = appendTimeline([], "requested", "buyer");
  const doc = (await databases.createDocument(
    DB,
    C.requests,
    ID.unique(),
    { ...input, buyer_id: uid, status: "requested", timeline: JSON.stringify(timeline) },
    requestDocPermissions(uid),
  )) as unknown as RequestDoc;
  void logDemand("request_created", input.category, input.city);
  const providers = (await databases.listDocuments(DB, C.providers, [Query.contains("categories", [input.category]), Query.limit(100)]))
    .documents as unknown as ProviderDoc[];
  const matched = matchProviders(providers, input);
  if (!matched.length) void logDemand("no_match", input.category, input.city);
  for (const p of matched.slice(0, 20)) void notify(p.owner_id, "New service request", "A new request matches your services");
  return { doc, matched: matched.length };
}
export async function myRequests(uid: string) {
  return (await databases.listDocuments(DB, C.requests, [Query.equal("buyer_id", uid), Query.orderDesc("$createdAt"), Query.limit(50)]))
    .documents as unknown as RequestDoc[];
}
export async function openRequestsFor(p: ProviderDoc) {
  if (!p.categories.length) return [];
  const docs = (
    await databases.listDocuments(DB, C.requests, [
      Query.equal("category", p.categories),
      Query.equal("status", ["requested", "quoted"]),
      Query.orderDesc("$createdAt"),
      Query.limit(100),
    ])
  ).documents as unknown as RequestDoc[];
  return docs.filter((r) => matchProviders([p], r).length > 0);
}
export const getRequest = async (id: string) => (await databases.getDocument(DB, C.requests, id)) as unknown as RequestDoc;

export async function transition(req: RequestDoc, to: RequestStatus, by: Actor, extra: Partial<RequestDoc> = {}, permissions?: string[]) {
  if (!canTransition(req.status, to, by)) throw new Error(`Not allowed: ${req.status} → ${to}`);
  const timeline = appendTimeline(parseTimeline(req), to, by);
  const { $id: _id, $createdAt: _c, ...data } = { ...extra, status: to, timeline: JSON.stringify(timeline) } as Partial<RequestDoc>;
  return databases.updateDocument(DB, C.requests, req.$id, data, permissions);
}

// ---- quotes ----
export async function quotesFor(requestId: string) {
  return (await databases.listDocuments(DB, C.quotes, [Query.equal("request_id", requestId), Query.limit(50)])).documents as unknown as QuoteDoc[];
}
export async function sendQuote(provider: ProviderDoc, req: RequestDoc, input: { price_egp: number; notes?: string; valid_hours: number }) {
  const valid_until = new Date(Date.now() + input.valid_hours * 3600_000).toISOString();
  const q = await databases.createDocument(
    DB,
    C.quotes,
    ID.unique(),
    { request_id: req.$id, provider_id: provider.$id, provider_user_id: provider.owner_id, buyer_id: req.buyer_id, price_egp: input.price_egp, notes: input.notes ?? "", valid_until, status: "pending" },
    quoteDocPermissions(req.buyer_id, provider.owner_id),
  );
  void notify(req.buyer_id, "New quote", "A provider sent you a quote");
  return q;
}
export async function acceptQuote(req: RequestDoc, q: QuoteDoc, all: QuoteDoc[]) {
  await databases.updateDocument(DB, C.quotes, q.$id, { status: "accepted" });
  for (const o of all) if (o.$id !== q.$id && o.status === "pending") await databases.updateDocument(DB, C.quotes, o.$id, { status: "declined" }).catch(() => {});
  // Buyer owns the request doc; quoted state is recorded when the buyer first views quotes.
  let r = req;
  if (r.status === "requested") r = (await transition(r, "quoted", "system")) as unknown as RequestDoc;
  await transition(
    r,
    "accepted",
    "buyer",
    { accepted_quote_id: q.$id, accepted_provider_user_id: q.provider_user_id },
    requestDocPermissions(req.buyer_id, q.provider_user_id),
  );
  void notify(q.provider_user_id, "Quote accepted", "Your quote was accepted");
}
export const declineQuote = (q: QuoteDoc) => databases.updateDocument(DB, C.quotes, q.$id, { status: "declined" });

// ---- chat (pattern from components/rx/OrderChat: list + Realtime subscribe) ----
export async function listMessages(requestId: string) {
  return (await databases.listDocuments(DB, C.messages, [Query.equal("request_id", requestId), Query.orderAsc("timestamp"), Query.limit(200)]))
    .documents as unknown as MessageDoc[];
}
export function subscribeMessages(requestId: string, onDoc: (m: MessageDoc) => void) {
  return client.subscribe(`databases.${DB}.collections.${C.messages}.documents`, (ev) => {
    const doc = ev.payload as MessageDoc;
    if (doc.request_id === requestId) onDoc(doc);
  });
}
export async function sendMessage(uid: string, req: RequestDoc, otherUserId: string, message: string) {
  const doc = await databases.createDocument(
    DB,
    C.messages,
    ID.unique(),
    { request_id: req.$id, sender_id: uid, message: message.slice(0, 2000), timestamp: new Date().toISOString() },
    messageDocPermissions(req.buyer_id, req.buyer_id === uid ? otherUserId : uid),
  );
  void notify(otherUserId, "New message", "You have a new message about a service request");
  return doc;
}

// ---- reports ----
export async function report(uid: string, target: { type: "request" | "provider" | "listing" | "message" | "quote"; id: string }, reason: string) {
  return databases.createDocument(
    DB,
    C.reports,
    ID.unique(),
    { reporter_id: uid, target_type: target.type, target_id: target.id, reason: reason.slice(0, 500), status: "open" },
    reportDocPermissions(),
  );
}
