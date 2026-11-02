/**
 * Appwrite data access for the services marketplace (Phase 1, behind VITE_MARKETPLACE_ENABLED).
 * Collections are defined in scripts/provision-marketplace-collections.mjs — NOT created live yet.
 */
import { ExecutionMethod, ID, Query } from "appwrite";
import { account, client, databases, functions } from "@/lib/appwrite";
import { execRx } from "@/lib/rx-exec";
import {
  MARKET_COLLECTIONS as C,
  MARKET_DB as DB,
  buildDemandSignal,
  isAdminLabels,
  listingDocPermissions,
  matchProviders,
  reportDocPermissions,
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
export type MessageDoc = { $id: string; request_id: string; quote_id: string; sender_id: string; message: string; timestamp: string };

/** All privileged writes (status, quotes, provider profile, chat, admin flags) go through this function. */
async function svc<T = Record<string, unknown>>(action: string, payload: Record<string, unknown>) {
  const r = await execRx<T & { notify_user_ids?: string[] }>("marketplace-service", { action, ...payload });
  if (!r.success) throw new Error(r.error || "Request failed");
  return r;
}

export const parseTimeline = (r: Pick<RequestDoc, "timeline">): TimelineEntry[] => {
  try {
    return JSON.parse(r.timeline || "[]");
  } catch {
    return [];
  }
};

export async function me() {
  const u = await account.get();
  return { id: u.$id, isAdmin: isAdminLabels(u.labels) };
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
/** Server-side upsert: verified/suspended can never be set by the client. */
export async function saveProvider(data: Omit<ProviderDoc, "$id" | "owner_id" | "verified" | "suspended">) {
  return svc<{ provider_id: string }>("upsert_provider", data);
}
export async function listListings(providerId?: string) {
  const q = [Query.limit(100), ...(providerId ? [Query.equal("provider_id", providerId)] : [Query.equal("active", true)])];
  return (await databases.listDocuments(DB, C.listings, q)).documents as unknown as ListingDoc[];
}
export async function saveListing(uid: string, providerId: string, data: Omit<ListingDoc, "$id" | "provider_id" | "owner_id">, id?: string) {
  if (id) return databases.updateDocument(DB, C.listings, id, data);
  return databases.createDocument(DB, C.listings, ID.unique(), { ...data, provider_id: providerId, owner_id: uid }, listingDocPermissions(uid));
}
export const deleteListing = (id: string) => databases.deleteDocument(DB, C.listings, id);
/** Admin only (enforced server-side by label/team check). */
export async function setProviderFlags(providerId: string, flags: { verified?: boolean; suspended?: boolean }) {
  return svc("set_provider_flags", { provider_id: providerId, ...flags });
}

const notifyAll = (ids: string[] | undefined, title: string, body: string) => (ids ?? []).forEach((id) => void notify(id, title, body));

// ---- requests ----
export async function createRequest(input: { category: ServiceCategory; description: string; city: string; area?: string; preferred_time?: string }) {
  const r = await svc<{ request_id: string; matched: number }>("create_request", input);
  void logDemand("request_created", input.category, input.city);
  if (!r.matched) void logDemand("no_match", input.category, input.city);
  notifyAll(r.notify_user_ids, "New service request", "A new request matches your services");
  return { doc: await getRequest(r.request_id), matched: r.matched };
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

/** in_progress / completed / cancelled — actor is derived server-side. */
export async function transition(req: RequestDoc, to: Extract<RequestStatus, "in_progress" | "completed" | "cancelled">) {
  const r = await svc("transition", { request_id: req.$id, to });
  notifyAll(r.notify_user_ids, "Request updated", "A service request status changed");
  return r;
}

// ---- quotes ----
export async function quotesFor(requestId: string) {
  return (await databases.listDocuments(DB, C.quotes, [Query.equal("request_id", requestId), Query.limit(50)])).documents as unknown as QuoteDoc[];
}
export async function sendQuote(req: RequestDoc, input: { price_egp: number; notes?: string; valid_hours: number }) {
  const r = await svc<{ quote_id: string }>("submit_quote", { request_id: req.$id, ...input });
  notifyAll(r.notify_user_ids, "New quote", "A provider sent you a quote");
  return r;
}
export async function respondQuote(q: QuoteDoc, decision: "accept" | "decline") {
  const r = await svc("respond_quote", { quote_id: q.$id, decision });
  notifyAll(r.notify_user_ids, decision === "accept" ? "Quote accepted" : "Quote declined", "A requester responded to your quote");
  return r;
}

// ---- per-quote chat (pattern from components/rx/OrderChat: list + Realtime subscribe) ----
export async function listMessages(quoteId: string) {
  return (await databases.listDocuments(DB, C.messages, [Query.equal("quote_id", quoteId), Query.orderAsc("timestamp"), Query.limit(200)]))
    .documents as unknown as MessageDoc[];
}
export function subscribeMessages(quoteId: string, onDoc: (m: MessageDoc) => void) {
  return client.subscribe(`databases.${DB}.collections.${C.messages}.documents`, (ev) => {
    const doc = ev.payload as MessageDoc;
    if (doc.quote_id === quoteId) onDoc(doc);
  });
}
export async function sendMessage(quoteId: string, message: string) {
  const r = await svc<{ message_id: string }>("send_message", { quote_id: quoteId, message: message.slice(0, 2000) });
  notifyAll(r.notify_user_ids, "New message", "You have a new message about a service request");
  return r;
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
