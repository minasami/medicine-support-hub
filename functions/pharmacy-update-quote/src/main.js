/**
 * pharmacy-update-quote — versioned quotes for Rx negotiation.
 * Locks when order status is confirmed|preparing|ready|delivered.
 * Notifies patient via Appwrite Messaging.
 *
 * Access: the caller is verified from the session JWT and must be a confirmed
 * member of the order's pharmacy team `pharmacy_<order.pharmacy_id>`. A
 * pharmacy_id in the body is ignored except as a consistency check. Quotes and
 * system messages get read permission for the order owner and that team only.
 */
import { z } from "zod";
import {
  DB,
  HttpError,
  orderChildPermissions,
  pharmacyTeamId,
  q,
  requireCaller,
  restDeps,
  uniqueId,
} from "./rx-access.js";

const COL_ORDERS = "orders";
const COL_QUOTES = "order_quotes";
const COL_MSGS = "order_messages";
const LOCKED = new Set(["confirmed", "preparing", "ready", "delivered"]);

export const InputSchema = z.object({
  order_id: z.string().min(1),
  // Optional and never trusted: the pharmacy comes from the order document.
  pharmacy_id: z.string().min(1).optional(),
  quoted_items: z
    .array(
      z.object({
        drug_name: z.string().min(1),
        dose: z.string().optional(),
        frequency: z.string().optional(),
        duration: z.string().optional(),
        quantity: z.number().nonnegative().optional(),
        price: z.number().nonnegative().optional(),
        alternative_of: z.string().optional(),
        reason: z.string().optional(),
        confidence: z.number().optional(),
      }),
    )
    .min(1),
  total_price: z.number().nonnegative(),
  notes: z.string().optional().default(""),
  currency: z.string().optional().default("EGP"),
  jwt: z.string().optional(),
});

function json(res, status, body) {
  return res.json(body, status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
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
    return {};
  }
}

async function notifyUser(messaging, userId, title, body, data, log) {
  if (!userId || !messaging) return null;
  try {
    const msg = await messaging.createPush(uniqueId(), title, body, [userId], data || undefined);
    return msg.$id;
  } catch (e) {
    log(`Messaging.createPush: ${e.message || e}`);
    return null;
  }
}

/** depsFactory(req) -> { db, teams, messaging, fetchAccount } */
export function createHandler(depsFactory) {
  return async ({ req, res, log, error }) => {
    if (req.method === "OPTIONS") return json(res, 204, {});
    const body = parseBody(req);
    const parsed = InputSchema.safeParse(body);
    if (!parsed.success) {
      return json(res, 400, { success: false, error: "Invalid input", issues: parsed.error.issues });
    }
    const input = parsed.data;
    const deps = (typeof depsFactory === "function" ? depsFactory(req) : depsFactory) || null;
    if (!deps || !deps.db || !deps.teams || !deps.fetchAccount) {
      return json(res, 500, { success: false, error: "Missing Appwrite credentials" });
    }
    const { db, teams, messaging } = deps;

    try {
      const callerId = await requireCaller(deps.fetchAccount, req.headers, body);
      let order;
      try {
        order = await db.getDocument(DB, COL_ORDERS, input.order_id);
      } catch (e) {
        if (e.status === 404 || e.code === 404) throw new HttpError(404, "Order not found");
        throw e;
      }
      const team = pharmacyTeamId(order.pharmacy_id);
      if (!team || !(await teams.isMember(team, callerId))) {
        throw new HttpError(403, "Only the assigned pharmacy can quote this order");
      }
      if (input.pharmacy_id && input.pharmacy_id !== order.pharmacy_id) {
        throw new HttpError(403, "pharmacy_id does not match order");
      }
      if (LOCKED.has(String(order.status))) {
        return json(res, 409, { success: false, error: "Quote locked after confirmation", status: order.status });
      }

      const permissions = orderChildPermissions(order.user_id, order.pharmacy_id);
      const prior = await db.listDocuments(DB, COL_QUOTES, [
        q.equal("order_id", input.order_id),
        q.orderDesc("version"),
        q.limit(1),
      ]);
      const nextVersion =
        prior.documents[0] && Number(prior.documents[0].version) ? Number(prior.documents[0].version) + 1 : 1;

      for (const qd of prior.documents) {
        if (qd.status === "active" || qd.status === "sent") {
          try {
            await db.updateDocument(DB, COL_QUOTES, qd.$id, { status: "superseded" });
          } catch (e) {
            log(`supersede ${qd.$id}: ${e.message || e}`);
          }
        }
      }

      const currency = input.currency || "EGP";
      const quote = await db.createDocument(
        DB,
        COL_QUOTES,
        uniqueId(),
        {
          order_id: input.order_id,
          pharmacy_id: order.pharmacy_id,
          quoted_items_json: JSON.stringify(input.quoted_items),
          total_price: input.total_price,
          notes: input.notes || "",
          status: "sent",
          version: nextVersion,
          currency,
        },
        permissions,
      );

      await db.updateDocument(DB, COL_ORDERS, input.order_id, {
        status: "quoted",
        current_quote_id: quote.$id,
        quote_price: input.total_price,
        currency,
      });

      try {
        await db.createDocument(
          DB,
          COL_MSGS,
          uniqueId(),
          {
            order_id: input.order_id,
            sender_id: callerId,
            sender_role: "system",
            message: `Pharmacy sent quote v${nextVersion}: ${input.total_price} ${currency}${input.notes ? ` — ${input.notes}` : ""}`,
            attachments: "[]",
            timestamp: new Date().toISOString(),
          },
          permissions,
        );
      } catch (e) {
        log(`order_messages: ${e.message || e}`);
      }

      const pushId = await notifyUser(
        messaging,
        order.user_id,
        "New pharmacy quote",
        `Your quote is ${input.total_price} ${currency} (v${nextVersion})`,
        { order_id: input.order_id, quote_id: quote.$id, deep_link: `/order/${input.order_id}` },
        log,
      );

      return json(res, 200, {
        success: true,
        quote_id: quote.$id,
        version: nextVersion,
        order_id: input.order_id,
        push_message_id: pushId,
      });
    } catch (err) {
      if (err instanceof HttpError) return json(res, err.status, { success: false, error: err.message });
      error(String(err.message || err));
      return json(res, 500, { success: false, error: "Quote failed" });
    }
  };
}

export default createHandler((req) => restDeps(process.env, req.headers || {}));
