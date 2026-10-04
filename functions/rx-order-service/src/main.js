/**
 * rx-order-service — server-side writes that must be visible to BOTH the patient
 * and the assigned pharmacy. A browser session cannot grant read access to a
 * team it is not in, so these documents are created here with explicit
 * per-document permissions (see rx-access.js).
 *
 * POST { action: "create_order", prescription_id, pharmacy_id, items? }
 *   Caller (verified JWT) must own the prescription. Creates the order with
 *   owner read/update/delete + read for team pharmacy_<pharmacy_id>, and marks
 *   the prescription as sent.
 *
 * POST { action: "send_message", order_id, message, attachments? }
 *   Caller must be the order owner or a confirmed member of the order's pharmacy
 *   team. sender_id / sender_role are derived server-side.
 *
 * Any user_id / sender_id / sender_role in the body is ignored.
 */
import {
  DB,
  HttpError,
  fileOwnedBy,
  orderChildPermissions,
  orderPermissions,
  pharmacyTeamId,
  q,
  requireCaller,
  restDeps,
  uniqueId,
} from "./rx-access.js";

const RX_BUCKET = process.env.APPWRITE_RX_BUCKET || "prescription-images";
const MAX_MESSAGE = 4000;
const MAX_ITEMS = 50;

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

async function getOr404(db, col, id, what) {
  if (!id) throw new HttpError(400, `${what} is required`);
  try {
    return await db.getDocument(DB, col, id);
  } catch (e) {
    if (e.status === 404 || e.code === 404) throw new HttpError(404, `${what} not found`);
    throw e;
  }
}

function normalizeItems(raw) {
  if (!Array.isArray(raw)) return null;
  return raw.slice(0, MAX_ITEMS).map((i) => ({
    drug_name: str(i?.drug_name, 256),
    dose: str(i?.dose, 128),
    confidence: Number.isFinite(Number(i?.confidence)) ? Number(i.confidence) : 0,
  })).filter((i) => i.drug_name);
}

export async function createOrder({ db }, callerId, body) {
  const prescriptionId = str(body.prescription_id, 64);
  const pharmacyId = str(body.pharmacy_id, 64);
  const rx = await getOr404(db, "prescriptions", prescriptionId, "Prescription");
  if (rx.user_id !== callerId) throw new HttpError(403, "This prescription belongs to another account");
  if (!pharmacyTeamId(pharmacyId)) throw new HttpError(400, "pharmacy_id is invalid");
  const pharmacy = await getOr404(db, "pharmacies", pharmacyId, "Pharmacy");
  if (pharmacy.is_active === false) throw new HttpError(409, "Pharmacy is not accepting orders");

  let items = normalizeItems(body.items);
  if (!items) {
    // Fall back to the stored prescription items (owned by the caller).
    const list = await db.listDocuments(DB, "prescription_items", [
      q.equal("prescription_id", prescriptionId),
      q.limit(MAX_ITEMS),
    ]);
    items = normalizeItems(
      (list.documents || []).map((d) => ({ drug_name: d.drug_name, dose: d.suggested_dose, confidence: d.confidence })),
    );
  }

  const order = await db.createDocument(
    DB,
    "orders",
    uniqueId(),
    {
      prescription_id: prescriptionId,
      user_id: callerId,
      pharmacy_id: pharmacyId,
      items_json: JSON.stringify(items),
      status: "sent",
      current_quote_id: "",
      quote_price: 0,
      currency: "EGP",
    },
    orderPermissions(callerId, pharmacyId),
  );
  await db.updateDocument(DB, "prescriptions", prescriptionId, { pharmacy_id: pharmacyId, status: "sent" });
  return { order_id: order.$id, pharmacy_team: pharmacyTeamId(pharmacyId) };
}

export async function sendMessage({ db, teams, storage }, callerId, body) {
  const orderId = str(body.order_id, 64);
  const order = await getOr404(db, "orders", orderId, "Order");
  let senderRole = "";
  if (order.user_id === callerId) senderRole = "user";
  else if (await teams.isMember(pharmacyTeamId(order.pharmacy_id), callerId)) senderRole = "pharmacy";
  if (!senderRole) throw new HttpError(403, "You are not part of this order");

  const message = str(body.message, MAX_MESSAGE);
  let attachments = [];
  if (Array.isArray(body.attachments)) attachments = body.attachments.map((a) => str(a, 128)).filter(Boolean).slice(0, 5);
  if (!message && !attachments.length) throw new HttpError(400, "Message is empty");
  for (const fileId of attachments) {
    let file = null;
    try {
      file = storage ? await storage.getFile(RX_BUCKET, fileId) : null;
    } catch {
      file = null;
    }
    if (!fileOwnedBy(file, callerId)) throw new HttpError(403, "Attachment not found for this account");
  }

  const doc = await db.createDocument(
    DB,
    "order_messages",
    uniqueId(),
    {
      order_id: orderId,
      sender_id: callerId,
      sender_role: senderRole,
      message,
      attachments: JSON.stringify(attachments),
      timestamp: new Date().toISOString(),
    },
    orderChildPermissions(order.user_id, order.pharmacy_id),
  );
  return { message_id: doc.$id, sender_role: senderRole };
}

/** depsFactory(req) -> { db, teams, storage, fetchAccount } */
export function createHandler(depsFactory) {
  return async ({ req, res, error }) => {
    if (req.method === "OPTIONS") return json(res, 204, {});
    if (req.method !== "POST") return json(res, 405, { success: false, error: "Method not allowed" });
    const body = parseBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(res, 400, { success: false, error: "Invalid JSON body" });
    }
    const deps = (typeof depsFactory === "function" ? depsFactory(req) : depsFactory) || null;
    if (!deps || !deps.db || !deps.teams || !deps.fetchAccount) {
      return json(res, 500, { success: false, error: "Missing Appwrite credentials" });
    }
    try {
      const callerId = await requireCaller(deps.fetchAccount, req.headers, body);
      if (body.action === "create_order") return json(res, 200, { success: true, ...(await createOrder(deps, callerId, body)) });
      if (body.action === "send_message") return json(res, 200, { success: true, ...(await sendMessage(deps, callerId, body)) });
      return json(res, 400, { success: false, error: "Unknown action" });
    } catch (err) {
      if (err instanceof HttpError) return json(res, err.status, { success: false, error: err.message });
      error(`rx-order-service: ${err.message || err}`);
      return json(res, 500, { success: false, error: "Request failed" });
    }
  };
}

export default createHandler((req) => restDeps(process.env, req.headers || {}));
