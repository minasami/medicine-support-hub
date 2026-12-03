/**
 * Company-side view of the B2B order-request pilot.
 *
 * Members of a VERIFIED pharma company's Appwrite team see the order requests addressed to
 * their company and can confirm receipt ("acknowledge"). Authorization is server-side only:
 *   - the caller comes from the Appwrite account JWT (never from the body);
 *   - the caller's teams come from GET /teams with that same JWT (Appwrite only returns teams
 *     with a confirmed membership), so no extra function API-key scope is needed;
 *   - a company is "theirs" only when its profile is verified AND its team id is one of the
 *     caller's teams. A body company_slug is a selector among those companies, never trusted;
 *   - every order query is scoped by the server-resolved company slug.
 * Companies never see admin-only fields (agreed value, commission, admin notes live in the
 * admin-only ledger and are never read here) nor internal ids/email flags.
 */
import { B2BError, ORDER_STATUSES, clip, requireUser, safeId, safeSlug } from "./access.js";

/** Receipt can be confirmed while a request is still open. Fulfilled/cancelled requests are closed. */
export const ACKNOWLEDGEABLE_STATUSES = new Set(["new", "contacted", "agreed"]);
/** Upper bound on caller teams / companies considered per call (capped reads). */
export const MAX_CALLER_TEAMS = 100;
export const MAX_CALLER_COMPANIES = 10;
/** Profiles fetched before the verified/team filter, so unverified profiles cannot crowd out a verified one. */
export const COMPANY_LOOKUP_LIMIT = 25;

const companyPageSize = (value, max = 50) => Math.max(1, Math.min(max, Number.parseInt(String(value ?? ""), 10) || 25));

/** Team that owns a company profile (provisioning writes the same id to both fields). */
export function teamOfProfile(profile) {
  return safeId(profile?.team_id || profile?.organization_id);
}

/** What a company member sees about a request addressed to their company. */
export function companyOrderView(row) {
  return {
    $id: row.$id,
    $createdAt: row.$createdAt,
    buyer_type: row.buyer_type,
    buyer_name: row.buyer_name,
    buyer_licence: row.buyer_licence,
    buyer_phone: row.buyer_phone,
    buyer_city: row.buyer_city,
    buyer_verified: Boolean(row.buyer_verified),
    product_name: row.product_name,
    quantity: row.quantity,
    note: row.note || "",
    status: row.status,
    company_acknowledged_at: row.company_acknowledged_at || null,
    can_acknowledge: !row.company_acknowledged_at && ACKNOWLEDGEABLE_STATUSES.has(row.status),
  };
}

async function callerTeamIds(ctx) {
  if (typeof ctx?.callerTeamIds !== "function") return [];
  let ids = [];
  try {
    ids = await ctx.callerTeamIds();
  } catch {
    return []; // fail closed
  }
  return [...new Set((Array.isArray(ids) ? ids : []).map(safeId).filter(Boolean))].slice(0, MAX_CALLER_TEAMS);
}

/** Verified company profiles whose team the caller is a confirmed member of. */
export async function callerCompanies(store, ctx) {
  const teams = await callerTeamIds(ctx);
  if (!teams.length) return [];
  const allowed = new Set(teams);
  const rows = await store.getCompaniesByTeamIds(teams, COMPANY_LOOKUP_LIMIT);
  return (rows || [])
    .filter((p) => p && p.verification_status === "verified" && allowed.has(teamOfProfile(p)) && safeSlug(p.company_slug))
    .slice(0, MAX_CALLER_COMPANIES);
}

const companySummary = (p) => ({ company_slug: safeSlug(p.company_slug), company_name: clip(p.display_name, 160) || safeSlug(p.company_slug) });

function noCompany() {
  return new B2BError(403, "Only members of a verified company team can view its order requests. / هذه الصفحة لأعضاء فريق شركة موثّقة فقط.");
}

export async function companyListOrders(store, body, account, ctx) {
  requireUser(account);
  const companies = await callerCompanies(store, ctx);
  if (!companies.length) throw noCompany();
  const hasSelector = body?.company_slug !== undefined && body?.company_slug !== null && body?.company_slug !== "";
  const wanted = hasSelector ? safeSlug(body.company_slug) : "";
  const company = hasSelector ? companies.find((p) => safeSlug(p.company_slug) === wanted) : companies[0];
  // Asking for a company the caller does not belong to is a denial, not a fallback.
  if (!company) throw noCompany();
  const status = clip(body?.status, 20);
  if (status && !ORDER_STATUSES.has(status)) throw new B2BError(400, "Unknown status.");
  const limit = companyPageSize(body?.limit);
  const slug = safeSlug(company.company_slug);
  let cursor = "";
  if (body?.cursor !== undefined && body?.cursor !== null && body?.cursor !== "") {
    // Appwrite resolves cursorAfter across the whole collection, so a foreign id would act as an
    // existence/time oracle. Only this company's own request ids are accepted; missing and foreign
    // ids get the same answer.
    cursor = safeId(body.cursor);
    const cursorRow = cursor ? await store.getOrder(cursor) : null;
    if (!cursorRow || cursorRow.company_slug !== slug) throw new B2BError(400, "Invalid page cursor.");
  }
  const rows = await store.listOrders({ status, companySlug: slug, limit, cursor });
  // Defence in depth: never return a row for another company even if the store misbehaves.
  const own = rows.filter((row) => row.company_slug === slug);
  return {
    ok: true,
    companies: companies.map(companySummary),
    company: companySummary(company),
    requests: own.map(companyOrderView),
    next_cursor: rows.length === limit && own.length === rows.length ? own[own.length - 1].$id : null,
  };
}

export async function acknowledgeOrder(store, body, account, ctx) {
  const user = requireUser(account);
  if (Array.isArray(body?.request_id) || Array.isArray(body?.ids) || body?.all === true) {
    throw new B2BError(400, "Confirm one request at a time.");
  }
  const id = safeId(body?.request_id);
  if (!id) throw new B2BError(400, "Missing request id.");
  const companies = await callerCompanies(store, ctx);
  if (!companies.length) throw noCompany();
  const row = await store.getOrder(id);
  const mine = row && companies.some((p) => safeSlug(p.company_slug) === row.company_slug);
  // Same answer for "missing" and "another company's" so ids cannot be probed.
  if (!mine) throw new B2BError(404, "Request not found.");
  if (row.company_acknowledged_at) {
    return { ok: true, already_acknowledged: true, request: companyOrderView(row) };
  }
  if (!ACKNOWLEDGEABLE_STATUSES.has(row.status)) {
    throw new B2BError(409, "This request is closed and can no longer be confirmed. / هذا الطلب مغلق ولا يمكن تأكيد استلامه.");
  }
  let updated;
  try {
    updated = await store.updateOrder(id, {
      company_acknowledged_at: new Date(store.now()).toISOString(),
      company_acknowledged_by: user.$id,
    });
  } catch (error) {
    // Before scripts/provision-b2b-collections.mjs --apply adds the two attributes, Appwrite rejects them.
    if (error?.status === 400 && /unknown attribute/i.test(String(error?.message || ""))) {
      throw new B2BError(503, "Receipt confirmation is not set up yet. Please try again later. / تأكيد الاستلام غير مفعّل بعد. حاول لاحقاً.");
    }
    throw error;
  }
  return { ok: true, already_acknowledged: false, request: companyOrderView(updated || row) };
}
