import { acknowledgeOrder, companyListOrders } from "./company.js";
import {
  B2BError,
  BUYER_STATUSES,
  COMMISSION_RATE,
  ORDER_STATUSES,
  buyerAccountView,
  adminOnlyPermissions,
  buyerView,
  checkRateLimit,
  clip,
  commissionDue,
  consentRecord,
  companyContact,
  isB2BAdmin,
  isHoneypotTripped,
  orderPermissions,
  parseAgreedValue,
  requireAdmin,
  requireUser,
  safeId,
  safeSlug,
  validateBuyer,
  validateOrder,
} from "./access.js";
import { adminInbox, sendOrderEmail } from "./notify.js";
import { resolveOrderProduct } from "./portfolio.js";
import { resolveOrderCompany, stemMatchEnabled } from "./slug-alias.js";

const pageSize = (value, max = 50) => Math.max(1, Math.min(max, Number.parseInt(String(value ?? ""), 10) || 25));

function adminOrderView(row, ledger = null) {
  const agreed = ledger?.agreed_value_egp ?? null;
  return {
    $id: row.$id,
    $createdAt: row.$createdAt,
    buyer_id: row.buyer_id,
    buyer_type: row.buyer_type,
    buyer_name: row.buyer_name,
    buyer_licence: row.buyer_licence,
    buyer_phone: row.buyer_phone,
    buyer_city: row.buyer_city,
    buyer_verified: Boolean(row.buyer_verified),
    company_slug: row.company_slug,
    company_name: row.company_name,
    company_verified: Boolean(row.company_verified),
    product_name: row.product_name,
    product_source: row.product_source,
    product_canonical_id: row.product_canonical_id || "",
    quantity: row.quantity,
    note: row.note || "",
    status: row.status,
    agreed_value_egp: agreed,
    // Prefer the stored ledger figure so a future rate change never rewrites history.
    commission_due_egp: agreed == null ? null : (ledger?.commission_due_egp ?? commissionDue(agreed)),
    admin_note: ledger?.admin_note || "",
    email_admin_sent: Boolean(row.email_admin_sent),
    email_company_sent: Boolean(row.email_company_sent),
    company_acknowledged_at: row.company_acknowledged_at || null,
  };
}

function adminBuyerView(row) {
  return {
    ...buyerAccountView(row),
    user_id: row.user_id,
    $createdAt: row.$createdAt,
    $updatedAt: row.$updatedAt || row.$createdAt,
    consented_at: row.consented_at || null,
    consent_version: row.consent_version || "",
    reviewed_by: row.reviewed_by || "",
    reviewed_at: row.reviewed_at || null,
    review_note: row.review_note || "",
  };
}

async function submitOrder(store, body, account, env, fetchImpl) {
  const user = requireUser(account);
  if (isHoneypotTripped(body)) throw new B2BError(400, "The request could not be sent.");
  const shape = validateOrder(body);
  // The company is resolved here, from Appwrite, whatever slug the browser sent (canonical, hashed
  // directory slug or compact route slug). Ambiguous or unmatched slugs resolve to no profile, which
  // means "unverified": the request goes to the MedS Hub admin only (see slug-alias.js).
  const hasPageSlug = body?.page_slug !== undefined && body?.page_slug !== null && body?.page_slug !== "";
  if (hasPageSlug && (typeof body.page_slug !== "string" || !safeSlug(body.page_slug))) throw new B2BError(400, "Unknown company. / شركة غير معروفة.");
  const company = await resolveOrderCompany(store, shape.company_slug, hasPageSlug ? body.page_slug : "", { stemMatch: stemMatchEnabled(env) });
  const profile = company.profile;
  // Server-side portfolio check before anything is saved (including the first-time registration):
  // the stored product name and id come from the company's portfolio in Appwrite, not from the client.
  const scoped = { ...shape, company_slug: company.slug || shape.company_slug, company_slugs: company.slugs };
  const { company_slugs: _slugs, ...base } = scoped;
  const order = { ...base, ...(await resolveOrderProduct(store, scoped, env)) };
  const recent = await store.listOrdersByBuyer(user.$id, 10);
  checkRateLimit(recent, order, store.now());

  let buyer = await store.getBuyerByUser(user.$id);
  if (!buyer) {
    // First request also files a pending registration for admin review (never auto-verified).
    const typed = validateBuyer(body);
    try {
      buyer = await store.createBuyer({ user_id: user.$id, ...typed, licence_declared: true, ...consentRecord(store.now()), status: "pending" }, adminOnlyPermissions());
    } catch (error) {
      if (error?.status !== 409) throw error;
      buyer = await store.getBuyerByUser(user.$id); // concurrent first request won the unique user_id index
      if (!buyer) throw error;
    }
  }
  if (buyer.status === "rejected") {
    throw new B2BError(403, "Your business registration was not approved. Update it on the B2B registration page or contact support.");
  }
  // The order always carries the identity stored on the registration (pending or verified), so what
  // companies receive matches what the admin reviews. Changes go through register_buyer.
  const identity = {
    buyer_type: buyer.buyer_type,
    buyer_name: buyer.buyer_name,
    licence_number: buyer.licence_number,
    phone: buyer.phone,
    city: buyer.city,
  };

  const contact = companyContact(profile);
  const saved = await store.createOrder(
    {
      buyer_id: user.$id,
      buyer_account_id: buyer.$id,
      buyer_type: identity.buyer_type,
      buyer_name: identity.buyer_name,
      buyer_licence: identity.licence_number,
      buyer_phone: identity.phone,
      buyer_city: identity.city,
      buyer_verified: buyer.status === "verified",
      company_slug: order.company_slug,
      company_name: clip(profile?.display_name, 160) || order.company_name_hint || order.company_slug,
      company_verified: contact.verified,
      product_name: order.product_name,
      product_source: order.product_source,
      product_canonical_id: order.product_canonical_id,
      quantity: order.quantity,
      note: order.note,
      status: "new",
      email_admin_sent: false,
      email_company_sent: false,
    },
    orderPermissions(user.$id, contact.teamId),
  );

  const [adminMail, companyMail] = await Promise.all([
    sendOrderEmail(env, saved, "admin", adminInbox(env), fetchImpl),
    contact.email
      ? sendOrderEmail(env, saved, "company", contact.email, fetchImpl)
      : Promise.resolve({ sent: false, reason: contact.verified ? "missing_recipient" : "company_not_verified" }),
  ]);
  if (adminMail.sent || companyMail.sent) {
    try {
      await store.updateOrder(saved.$id, { email_admin_sent: adminMail.sent, email_company_sent: companyMail.sent });
    } catch {
      /* the request is saved; email flags are best-effort */
    }
  }
  return {
    ok: true,
    request: buyerView(saved),
    buyer_status: buyer.status,
    company_notified: companyMail.sent,
    admin_notified: adminMail.sent,
  };
}

async function registerBuyer(store, body, account) {
  const user = requireUser(account);
  if (isHoneypotTripped(body)) throw new B2BError(400, "The registration could not be sent.");
  const identity = validateBuyer(body);
  const existing = await store.getBuyerByUser(user.$id);
  if (existing?.status === "verified") {
    throw new B2BError(409, "Your business is already verified. Contact support to change verified details.");
  }
  if (existing) {
    // Editing a pending or rejected registration sends it back to pending; review fields are cleared.
    const updated = await store.updateBuyer(existing.$id, {
      ...identity,
      licence_declared: true,
      ...consentRecord(store.now()),
      status: "pending",
      reviewed_by: "",
      reviewed_at: null,
      review_note: "",
    });
    return { ok: true, buyer: buyerAccountView(updated) };
  }
  const created = await store.createBuyer(
    { user_id: user.$id, ...identity, licence_declared: true, ...consentRecord(store.now()), status: "pending" },
    adminOnlyPermissions(),
  );
  return { ok: true, buyer: buyerAccountView(created) };
}

async function reviewBuyer(store, body, account, env) {
  const admin = requireAdmin(account, env);
  // Exactly one registration per call. No bulk, batch or auto-approve path exists.
  if (Array.isArray(body.buyer_account_id) || Array.isArray(body.ids) || body.all === true) {
    throw new B2BError(400, "Review one registration at a time.");
  }
  const id = safeId(body.buyer_account_id);
  if (!id) throw new B2BError(400, "Missing registration id.");
  const decision = clip(body.decision, 10);
  if (decision !== "approve" && decision !== "reject") throw new B2BError(400, "Decision must be approve or reject.");
  const row = await store.getBuyer(id);
  if (!row) throw new B2BError(404, "Registration not found.");
  if (row.status !== "pending") throw new B2BError(409, "Only pending registrations can be reviewed.");
  if (
    decision === "approve" &&
    (clip(body.confirm_licence, 64) !== row.licence_number ||
      clip(body.confirm_updated_at, 40) !== String(row.$updatedAt || row.$createdAt || ""))
  ) {
    // Guards against approving details that changed after the admin loaded the queue.
    throw new B2BError(409, "This registration changed since you loaded the queue. Reload and check again.");
  }
  const note = clip(body.note, 500);
  if (decision === "reject" && note.length < 3) throw new B2BError(400, "Add a short reason when rejecting.");
  const updated = await store.updateBuyer(id, {
    status: decision === "approve" ? "verified" : "rejected",
    reviewed_by: admin.$id,
    reviewed_at: new Date(store.now()).toISOString(),
    review_note: note,
  });
  return { ok: true, buyer: adminBuyerView(updated) };
}

async function updateOrder(store, body, account, env) {
  const admin = requireAdmin(account, env);
  const id = safeId(body.request_id);
  if (!id) throw new B2BError(400, "Missing request id.");
  const row = await store.getOrder(id);
  if (!row) throw new B2BError(404, "Request not found.");
  const patch = {};
  const ledgerPatch = {};
  if (body.status !== undefined) {
    const status = clip(body.status, 20);
    if (!ORDER_STATUSES.has(status)) throw new B2BError(400, "Unknown status.");
    patch.status = status;
  }
  if (body.agreed_value_egp !== undefined) {
    const value = parseAgreedValue(body.agreed_value_egp);
    ledgerPatch.agreed_value_egp = value;
    ledgerPatch.commission_rate = value == null ? null : COMMISSION_RATE;
    ledgerPatch.commission_due_egp = commissionDue(value);
  }
  if (body.admin_note !== undefined) ledgerPatch.admin_note = clip(body.admin_note, 1000);
  if (!Object.keys(patch).length && !Object.keys(ledgerPatch).length) throw new B2BError(400, "Nothing to update.");
  const updated = Object.keys(patch).length ? await store.updateOrder(id, patch) : row;
  const ledger = Object.keys(ledgerPatch).length
    ? await store.upsertLedger(id, { ...ledgerPatch, updated_by: admin.$id }, adminOnlyPermissions())
    : (await store.getLedgers([id]))[0] || null;
  return { ok: true, request: adminOrderView(updated, ledger) };
}

/**
 * ctx.callerTeamIds(): async () => string[] — the caller's confirmed Appwrite team ids, read with the
 * caller's own JWT in main.js. Only the company_* actions use it; tests pass a stub.
 */
export async function handleAction(store, action, body = {}, account = null, env = {}, fetchImpl = globalThis.fetch, ctx = {}) {
  const name = clip(action, 40);
  if (!name) throw new B2BError(400, "Missing action.");

  if (name === "my_b2b_status") {
    const user = requireUser(account);
    const buyer = await store.getBuyerByUser(user.$id);
    const requests = await store.listOrdersByBuyer(user.$id, 25);
    return { ok: true, buyer: buyerAccountView(buyer), requests: requests.map(buyerView), is_admin: isB2BAdmin(user, env) };
  }
  if (name === "register_buyer") return registerBuyer(store, body, account);
  if (name === "submit_order_request") return submitOrder(store, body, account, env, fetchImpl);

  if (name === "admin_list_orders") {
    requireAdmin(account, env);
    const status = clip(body.status, 20);
    if (status && !ORDER_STATUSES.has(status)) throw new B2BError(400, "Unknown status.");
    const companySlug = body.company_slug ? safeSlug(body.company_slug) : "";
    if (body.company_slug && !companySlug) throw new B2BError(400, "Unknown company.");
    const limit = pageSize(body.limit);
    const rows = await store.listOrders({ status, companySlug, limit, cursor: body.cursor });
    const ledgers = new Map((await store.getLedgers(rows.map((row) => row.$id))).map((row) => [row.$id, row]));
    return { ok: true, requests: rows.map((row) => adminOrderView(row, ledgers.get(row.$id) || null)), next_cursor: rows.length === limit ? rows[rows.length - 1].$id : null };
  }
  if (name === "admin_update_order") return updateOrder(store, body, account, env);

  if (name === "admin_list_buyers") {
    requireAdmin(account, env);
    const status = clip(body.status, 20) || "pending";
    if (!BUYER_STATUSES.has(status)) throw new B2BError(400, "Unknown status.");
    const limit = pageSize(body.limit);
    const rows = await store.listBuyers({ status, limit, cursor: body.cursor });
    return { ok: true, buyers: rows.map(adminBuyerView), next_cursor: rows.length === limit ? rows[rows.length - 1].$id : null };
  }
  if (name === "admin_review_buyer") return reviewBuyer(store, body, account, env);

  if (name === "company_list_orders") return companyListOrders(store, body, account, ctx);
  if (name === "company_acknowledge_order") return acknowledgeOrder(store, body, account, ctx);

  throw new B2BError(400, "Unknown action.");
}
