/**
 * delete-account — signed-in user deletes their own account and data.
 *
 * Security model:
 *  - The caller is identified ONLY by verifying an Appwrite JWT server-side
 *    (GET /account with X-Appwrite-JWT). Any user id in the body, query string
 *    or x-appwrite-user-id header is ignored, so user A can never name user B.
 *  - Every query is scoped to that verified id. Storage files are deleted only
 *    when their own permissions show the caller owns them, because document
 *    fields such as prescriptions.image_id are client-writable.
 *  - Data is removed first and the Appwrite user last. Any unexpected failure
 *    aborts before the user is deleted, so the request can be retried safely.
 *
 * All I/O goes through the injectable `api`, so this file is tested offline.
 */

export const DB = "medicine_support_hub";
export const RX_BUCKET = "prescription-images";
export const CONFIRM_WORD = "DELETE";
export const DELETED_USER = "deleted-user";
/** Replacement values for B2B order rows kept for accounting. Required attributes cannot be empty, so use markers. */
export const B2B_ANON = Object.freeze({
  buyer_name: "[deleted buyer]",
  buyer_licence: "[deleted]",
  buyer_phone: "[deleted]",
  buyer_city: "[deleted]",
});
const PAGE = 100;
const MAX_PAGES = 500;

/** What happens to each kind of data. Mirrors the public /account-deletion page. */
export const DELETION_PLAN = Object.freeze({
  deleted: [
    "prescriptions (user_id) with their prescription_items, OCR annotations and owned images in the prescription-images bucket",
    "orders the user placed (user_id) with their order_quotes, order_messages and owned message attachments",
    "annotations (user_id)",
    "user_watchlist price alerts and saved medicines (user_id)",
    "fcm_tokens push tokens (user_id)",
    "user_profiles and user_trust (user_id)",
    "mcp_support_requests medicine support requests (user_id)",
    "company_profile_claims and company_team_members (user_id)",
    "platform_permissions role grants (user_id)",
    "professional_records (owner)",
    "drug_contributions not yet applied to the catalog (contributor_id, status other than approved/applied)",
    "b2b_buyer_accounts B2B pilot registrations (user_id): business name, licence, phone, city, consent record",
    "the Appwrite user: email, name, password, sessions, OAuth identities, push targets and team memberships",
  ],
  anonymized: [
    "drug_contributions already approved/applied: contributor_id cleared; the public catalog correction stays",
    "medicines.contributed_by_user_id cleared; public catalog entries stay",
    "search_logs.user_id cleared; anonymous search analytics stay",
    "order_messages the user sent in other people's orders (for example as a pharmacist): sender_id replaced so the other party keeps their order history",
    "pharmacies owner_user_id / user_id / notify_user_id cleared; the public pharmacy listing stays",
    "donation_listings, donation_lots and manufacturer_stock_batches created_by cleared; organization records stay",
    "b2b_order_requests B2B pilot order requests (buyer_id): buyer name, licence, phone, city, account id and note replaced; company, product, quantity and status stay, and the admin ledger row (agreed value, commission) stays with its free-text note cleared, for accounting",
  ],
});

const RETAINED_CONTRIBUTION_STATUSES = new Set(["approved", "applied"]);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const eq = (attribute, value) => JSON.stringify({ method: "equal", attribute, values: [value] });

function isNotFound(err) {
  return err && (err.status === 404 || err.code === 404);
}

function parseIds(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [String(parsed)].filter(Boolean);
  } catch {
    return [String(raw)].filter(Boolean);
  }
}

/** Resolve the caller from a JWT. Throws HttpError(401) when it cannot be verified. */
export async function resolveCaller(fetchAccount, jwt) {
  if (typeof jwt !== "string" || jwt.length < 20 || jwt.length > 4096) {
    throw new HttpError(401, "Sign in again to delete your account.");
  }
  let account;
  try {
    account = await fetchAccount(jwt);
  } catch {
    throw new HttpError(401, "Sign in again to delete your account.");
  }
  const id = account && typeof account.$id === "string" ? account.$id : "";
  if (!id) throw new HttpError(401, "Sign in again to delete your account.");
  return id;
}

/** Repeatedly list matching documents and process them until none remain. */
async function drain(api, collection, attribute, value, handle, summary) {
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let docs;
    try {
      docs = await api.list(DB, collection, [eq(attribute, value), JSON.stringify({ method: "limit", values: [PAGE] })]);
    } catch (err) {
      if (isNotFound(err)) {
        summary.skipped.push(collection);
        return;
      }
      throw err;
    }
    if (!docs.length) return;
    for (const doc of docs) await handle(doc);
  }
  throw new Error(`Too many ${collection} documents to process in one request`);
}

function count(summary, key, action) {
  const bucket = summary[action];
  bucket[key] = (bucket[key] || 0) + 1;
}

async function deleteDoc(api, collection, id, summary) {
  try {
    await api.deleteDoc(DB, collection, id);
    count(summary, collection, "deleted");
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
}

async function anonymize(api, collection, id, data, summary, permissions) {
  try {
    await api.updateDoc(DB, collection, id, data, permissions);
    count(summary, collection, "anonymized");
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
}

/** Delete a storage file only when its own permissions show the caller owns it. */
async function deleteOwnedFile(api, bucket, fileId, userId, summary) {
  if (!fileId) return;
  let file;
  try {
    file = await api.getFile(bucket, fileId);
  } catch (err) {
    if (isNotFound(err)) return;
    throw err;
  }
  const perms = Array.isArray(file?.$permissions) ? file.$permissions : [];
  const owner = `"user:${userId}"`;
  const owned = perms.some((p) => typeof p === "string" && p.includes(owner) && /^(delete|write)\(/.test(p));
  if (!owned) {
    summary.filesNotOwned += 1;
    return;
  }
  try {
    await api.deleteFile(bucket, fileId);
    count(summary, `files:${bucket}`, "deleted");
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
}

/** Delete or anonymize everything belonging to `userId`, then delete the user. */
export async function deleteAccountData(api, userId) {
  if (typeof userId !== "string" || !userId) throw new Error("A verified user id is required");
  const summary = { deleted: {}, anonymized: {}, skipped: [], filesNotOwned: 0, userDeleted: false };
  const del = (collection) => (doc) => deleteDoc(api, collection, doc.$id, summary);

  // Prescriptions, their items, OCR annotations and images.
  await drain(api, "prescriptions", "user_id", userId, async (rx) => {
    await deleteOwnedFile(api, RX_BUCKET, rx.image_id, userId, summary);
    await drain(api, "prescription_items", "prescription_id", rx.$id, del("prescription_items"), summary);
    await drain(api, "annotations", "prescription_id", rx.$id, del("annotations"), summary);
    await deleteDoc(api, "prescriptions", rx.$id, summary);
  }, summary);

  // Orders the user placed, with quotes, messages and attachments.
  await drain(api, "orders", "user_id", userId, async (order) => {
    await drain(api, "order_messages", "order_id", order.$id, async (msg) => {
      for (const fileId of parseIds(msg.attachments)) {
        await deleteOwnedFile(api, RX_BUCKET, fileId, userId, summary);
      }
      await deleteDoc(api, "order_messages", msg.$id, summary);
    }, summary);
    await drain(api, "order_quotes", "order_id", order.$id, del("order_quotes"), summary);
    await deleteDoc(api, "orders", order.$id, summary);
  }, summary);

  // Messages the user sent in other people's orders stay with that order, without the user id.
  await drain(api, "order_messages", "sender_id", userId, async (msg) => {
    for (const fileId of parseIds(msg.attachments)) {
      await deleteOwnedFile(api, RX_BUCKET, fileId, userId, summary);
    }
    await anonymize(api, "order_messages", msg.$id, { sender_id: DELETED_USER }, summary);
  }, summary);

  for (const [collection, attribute] of [
    ["annotations", "user_id"],
    ["user_watchlist", "user_id"],
    ["fcm_tokens", "user_id"],
    ["user_profiles", "user_id"],
    ["user_trust", "user_id"],
    ["mcp_support_requests", "user_id"],
    ["company_profile_claims", "user_id"],
    ["company_team_members", "user_id"],
    ["platform_permissions", "user_id"],
    ["professional_records", "owner"],
  ]) {
    await drain(api, collection, attribute, userId, del(collection), summary);
  }

  await drain(api, "drug_contributions", "contributor_id", userId, async (doc) => {
    if (RETAINED_CONTRIBUTION_STATUSES.has(String(doc.status || "").toLowerCase())) {
      await anonymize(api, "drug_contributions", doc.$id, { contributor_id: "" }, summary);
    } else {
      await deleteDoc(api, "drug_contributions", doc.$id, summary);
    }
  }, summary);

  for (const [collection, attribute] of [
    ["medicines", "contributed_by_user_id"],
    ["search_logs", "user_id"],
    ["pharmacies", "owner_user_id"],
    ["pharmacies", "user_id"],
    ["pharmacies", "notify_user_id"],
    ["donation_listings", "created_by"],
    ["donation_lots", "created_by"],
    ["manufacturer_stock_batches", "created_by"],
  ]) {
    await drain(api, collection, attribute, userId,
      (doc) => anonymize(api, collection, doc.$id, { [attribute]: "" }, summary), summary);
  }

  // B2B pilot (collections exist only after the owner provisions them; drain skips a missing collection).
  // Order rows are kept for accounting with the buyer identity replaced, and the user's read permission removed.
  // The admin ledger row (same id) keeps agreed value and commission; its free-text admin note may name the buyer, so it is cleared.
  await drain(api, "b2b_order_requests", "buyer_id", userId, async (order) => {
    // Ledger first: once the order row no longer carries buyer_id a retry could not find it again.
    try {
      await api.updateDoc(DB, "b2b_order_ledger", order.$id, { admin_note: "" });
      count(summary, "b2b_order_ledger", "anonymized");
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
    // Only touch permissions when the row reports them; never send an empty list by accident.
    const perms = Array.isArray(order.$permissions)
      ? order.$permissions.filter((p) => !(typeof p === "string" && (p.includes(`"user:${userId}"`) || p.includes(`"user:${userId}/`))))
      : undefined;
    await anonymize(
      api,
      "b2b_order_requests",
      order.$id,
      { buyer_id: DELETED_USER, buyer_account_id: "", ...B2B_ANON, note: "" },
      summary,
      perms,
    );
  }, summary);
  await drain(api, "b2b_buyer_accounts", "user_id", userId, del("b2b_buyer_accounts"), summary);

  // Last: the Appwrite user (sessions, identities, targets, memberships go with it).
  try {
    await api.deleteUser(userId);
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  summary.userDeleted = true;
  return summary;
}

/**
 * Full request handling, independent of the Appwrite runtime.
 * deps: { fetchAccount(jwt), api }
 */
export async function handleDeleteRequest({ method, headers = {}, body }, deps) {
  if (method === "OPTIONS") return { status: 204, body: {} };
  if (method !== "POST") return { status: 405, body: { error: "Method not allowed" } };
  if (!body || typeof body !== "object" || Array.isArray(body) || body.confirm !== CONFIRM_WORD) {
    return { status: 400, body: { error: `Type ${CONFIRM_WORD} to confirm account deletion.` } };
  }
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [String(k).toLowerCase(), v]));
  // Prefer the JWT Appwrite injects for the executing session; fall back to one sent in the body.
  const jwt = lower["x-appwrite-user-jwt"] || body.jwt;
  let userId;
  try {
    userId = await resolveCaller(deps.fetchAccount, jwt);
  } catch (err) {
    return { status: err.status || 401, body: { error: err.message } };
  }
  try {
    const summary = await deleteAccountData(deps.api, userId);
    return { status: 200, body: { deleted: true, summary } };
  } catch {
    return { status: 500, body: { error: "Account deletion did not finish. Nothing more was removed after the failure; please try again or email us." } };
  }
}
