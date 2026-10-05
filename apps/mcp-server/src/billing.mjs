import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  getMcpBillingPurchase,
  grantMcpPaidCreditPack,
  quotaSubject,
  registerMcpBillingPurchase,
  revokeMcpPaidCreditPack,
  updateMcpBillingPurchase,
} from "./usage.mjs";

const PROVIDER = "geidea";
const DEFAULT_API_BASE = "https://api.merchant.geidea.net";
const DEFAULT_HPP_BASE = "https://www.merchant.geidea.net";

function billingError(message) {
  return Object.assign(new Error(message), { code: -32030 });
}

function httpsOrigin(name, fallback) {
  const raw = String(process.env[name] || fallback).replace(/\/$/, "");
  const url = new URL(raw);
  if (url.protocol !== "https:") {
    throw billingError(`${name} must use HTTPS.`);
  }
  return url.origin;
}

function geideaApiBase() {
  return httpsOrigin("GEIDEA_API_BASE_URL", DEFAULT_API_BASE);
}

function geideaHppBase() {
  return httpsOrigin("GEIDEA_HPP_BASE_URL", DEFAULT_HPP_BASE);
}

function merchantPublicKey() {
  const value = String(process.env.GEIDEA_MERCHANT_PUBLIC_KEY || "").trim();
  if (!value) throw billingError("GEIDEA_MERCHANT_PUBLIC_KEY is not configured.");
  return value;
}

function apiPassword() {
  const value = String(process.env.GEIDEA_API_PASSWORD || "").trim();
  if (!value) throw billingError("GEIDEA_API_PASSWORD is not configured.");
  return value;
}

function callbackSecret() {
  const value = String(process.env.GEIDEA_CALLBACK_SECRET || "").trim();
  if (value.length < 24) {
    throw billingError("GEIDEA_CALLBACK_SECRET must be at least 24 characters.");
  }
  return value;
}

function packConfig() {
  const credits = Number(process.env.MCP_REQUEST_PACK_CREDITS || 0);
  const amountMinor = Number(process.env.MCP_REQUEST_PACK_AMOUNT_MINOR || 0);
  const currency = String(process.env.MCP_REQUEST_PACK_CURRENCY || "EGP").toUpperCase();

  if (!Number.isSafeInteger(credits) || credits < 1 || credits > 1_000_000) {
    throw billingError("MCP_REQUEST_PACK_CREDITS is not configured.");
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 1_000_000_000) {
    throw billingError("MCP_REQUEST_PACK_AMOUNT_MINOR is not configured.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw billingError("MCP_REQUEST_PACK_CURRENCY is invalid.");
  }
  return { credits, amountMinor, currency };
}

function publicSite() {
  return httpsOrigin("PUBLIC_SITE_URL", "https://medicinesupport.app");
}

function mcpPublicUrl() {
  return httpsOrigin("MCP_PUBLIC_URL", "https://mcp.medicinesupport.app");
}

function subjectForUser(user) {
  if (!user?.userId) {
    throw Object.assign(new Error("Authentication required for MCP billing."), {
      code: -32001,
    });
  }
  return quotaSubject({ userId: user.userId });
}

function basicAuth() {
  return `Basic ${Buffer.from(`${merchantPublicKey()}:${apiPassword()}`).toString("base64")}`;
}

function geideaTimestamp(date = new Date()) {
  const iso = date.toISOString();
  return `${iso.slice(0, 10).replaceAll("-", "/")} ${iso.slice(11, 19)}`;
}

export function signGeideaSession({
  amount,
  currency,
  merchantReferenceId,
  timestamp,
  publicKey = merchantPublicKey(),
  password = apiPassword(),
}) {
  const amountText = Number(amount).toFixed(2);
  return createHmac("sha256", password)
    .update(`${publicKey}${amountText}${currency}${merchantReferenceId}${timestamp}`)
    .digest("base64");
}


export function signGeideaCallback({
  amount,
  currency,
  orderId,
  status,
  merchantReferenceId,
  timestamp,
  publicKey = merchantPublicKey(),
  password = apiPassword(),
}) {
  const amountText = Number(amount).toFixed(2);
  if (
    !Number.isFinite(Number(amount)) ||
    !currency ||
    !orderId ||
    !status ||
    !merchantReferenceId ||
    !timestamp
  ) {
    throw billingError("Geidea callback is missing signed fields.");
  }
  return createHmac("sha256", password)
    .update(
      `${publicKey}${amountText}${currency}${orderId}${status}${merchantReferenceId}${timestamp}`,
    )
    .digest("base64");
}

export function verifyGeideaCallbackSignature(
  callback,
  {
    publicKey = merchantPublicKey(),
    password = apiPassword(),
  } = {},
) {
  const order = callback?.order || callback || {};
  const received = String(
    callback?.signature ||
      order?.signature ||
      callback?.callbackSignature ||
      order?.callbackSignature ||
      "",
  );
  if (!received) return false;

  const expected = signGeideaCallback({
    amount: order?.amount ?? callback?.amount,
    currency: String(order?.currency ?? callback?.currency ?? "").toUpperCase(),
    orderId: String(order?.orderId ?? callback?.orderId ?? ""),
    status: String(order?.status ?? callback?.status ?? ""),
    merchantReferenceId: String(
      order?.merchantReferenceId ?? callback?.merchantReferenceId ?? "",
    ),
    timestamp: String(
      order?.timeStamp ??
        order?.timestamp ??
        callback?.timeStamp ??
        callback?.timestamp ??
        "",
    ),
    publicKey,
    password,
  });
  return safeSecretEqual(received, expected);
}

function urlFromEnv(name, fallback) {
  const url = new URL(String(process.env[name] || fallback));
  if (url.protocol !== "https:") {
    throw billingError(`${name} must use HTTPS.`);
  }
  return url.toString();
}

export function buildGeideaSessionBody(
  user,
  { language = "en" } = {},
  purchaseId = randomUUID(),
) {
  const subjectKey = subjectForUser(user);
  const config = packConfig();
  const amount = Number((config.amountMinor / 100).toFixed(2));
  const timestamp = geideaTimestamp();
  const callbackUrl = urlFromEnv(
    "MCP_GEIDEA_CALLBACK_URL",
    `${mcpPublicUrl()}/billing/geidea-webhook`,
  );
  const returnUrl = urlFromEnv(
    "MCP_GEIDEA_RETURN_URL",
    `${publicSite()}/account?mcp=payment-returned`,
  );
  const lang = String(language || "en").toLowerCase() === "ar" ? "ar" : "en";

  const request = {
    amount,
    currency: config.currency,
    timestamp,
    merchantReferenceId: purchaseId,
    signature: signGeideaSession({
      amount,
      currency: config.currency,
      merchantReferenceId: purchaseId,
      timestamp,
    }),
    paymentOperation: "Pay",
    language: lang,
    callbackUrl,
    returnUrl,
    initiatedBy: "Internet",
    metadata: {
      purpose: "mcp_request_pack",
    },
    callbackHeaders: {
      "X-MSH-Callback-Secret": callbackSecret(),
    },
    customer: {
      email: String(user.email || "").slice(0, 254) || undefined,
    },
  };

  return { request, config, purchaseId, subjectKey };
}

async function createGeideaSession(body) {
  const response = await fetch(
    `${geideaApiBase()}/payment-intent/api/v2/direct/session`,
    {
      method: "POST",
      headers: {
        Authorization: basicAuth(),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    },
  );
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }
  if (!response.ok || !data?.session?.id) {
    throw billingError(
      String(
        data?.detailedResponseMessage ||
          data?.responseMessage ||
          data?.message ||
          text ||
          "Geidea checkout session failed",
      ).slice(0, 300),
    );
  }
  return data;
}

export function geideaCheckoutUrl(sessionId) {
  return `${geideaHppBase()}/hpp/checkout/?${encodeURIComponent(String(sessionId))}`;
}

export async function createMcpRequestPackCheckout(user, args = {}) {
  const built = buildGeideaSessionBody(user, args);
  await registerMcpBillingPurchase({
    purchaseId: built.purchaseId,
    provider: PROVIDER,
    subjectKey: built.subjectKey,
    credits: built.config.credits,
    amountMinor: built.config.amountMinor,
    currency: built.config.currency,
  });

  let session;
  try {
    session = await createGeideaSession(built.request);
  } catch (error) {
    await updateMcpBillingPurchase({
      provider: PROVIDER,
      purchaseId: built.purchaseId,
      status: "failed",
    }).catch(() => {});
    throw error;
  }

  return {
    provider: PROVIDER,
    purpose: "mcp_request_pack",
    purchase_reference: built.purchaseId,
    session_id: session.session.id,
    checkout_url: geideaCheckoutUrl(session.session.id),
    credits: built.config.credits,
    amount_minor: built.config.amountMinor,
    currency: built.config.currency,
    google_pay:
      "Available when Google Pay is enabled for the Geidea merchant account/Checkout.",
    note:
      "No credits are granted by redirect or client UI. Fulfillment happens only after the server verifies the Geidea order.",
  };
}

async function fetchGeideaOrder(orderId) {
  const response = await fetch(
    `${geideaApiBase()}/pgw/api/v1/direct/order/${encodeURIComponent(orderId)}`,
    {
      headers: {
        Authorization: basicAuth(),
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10000),
    },
  );
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { message: text };
  }
  if (!response.ok || !data?.order) {
    throw billingError(
      String(
        data?.detailedResponseMessage ||
          data?.responseMessage ||
          data?.message ||
          text ||
          "Could not verify Geidea order",
      ).slice(0, 300),
    );
  }
  return data.order;
}

function safeSecretEqual(received, expected) {
  const a = Buffer.from(String(received || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

function paymentTransaction(order) {
  const rows = Array.isArray(order?.transactions) ? order.transactions : [];
  return [...rows]
    .reverse()
    .find(
      (row) =>
        String(row?.type || "").toLowerCase() === "pay" &&
        String(row?.status || "").toLowerCase() === "success" &&
        row?.transactionId,
    );
}

function amountMinorFromOrder(order) {
  const amount = Number(order?.amount);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

function isRefundedOrVoided(order) {
  return (
    Number(order?.totalRefundedAmount || 0) > 0 ||
    /refund|void/i.test(String(order?.refundStatus || "")) ||
    /refund|void/i.test(String(order?.detailedStatus || ""))
  );
}

async function readJsonBody(request) {
  if (
    request.body &&
    typeof request.body === "object" &&
    !Buffer.isBuffer(request.body)
  ) {
    return request.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 262144) {
      throw billingError("Geidea callback body is too large.");
    }
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

export async function handleGeideaWebhook(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { error: "method_not_allowed" });
  }

  try {
    if (
      !safeSecretEqual(
        request.headers?.["x-msh-callback-secret"],
        callbackSecret(),
      )
    ) {
      return sendJson(response, 401, { error: "invalid_callback_secret" });
    }

    const callback = await readJsonBody(request);
    if (!verifyGeideaCallbackSignature(callback)) {
      return sendJson(response, 401, { error: "invalid_callback_signature" });
    }
    const callbackOrder = callback?.order || callback;
    const orderId = String(callbackOrder?.orderId || "");
    if (!orderId) {
      return sendJson(response, 400, { error: "missing_order_id" });
    }

    // Never fulfill from callback fields alone. Fetch the authoritative order
    // directly from Geidea with merchant credentials.
    const order = await fetchGeideaOrder(orderId);
    const purchaseId = String(order?.merchantReferenceId || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(purchaseId)) {
      return sendJson(response, 200, { received: true, ignored: true });
    }

    const purchase = await getMcpBillingPurchase({
      provider: PROVIDER,
      purchaseId,
    });
    if (!purchase?.purchase_id) {
      return sendJson(response, 404, { error: "purchase_not_found" });
    }

    const amountMinor = amountMinorFromOrder(order);
    if (
      amountMinor !== Number(purchase.amount_minor) ||
      String(order?.currency || "").toUpperCase() !==
        String(purchase.currency || "").toUpperCase()
    ) {
      throw billingError("Geidea order amount/currency does not match purchase policy.");
    }

    if (isRefundedOrVoided(order)) {
      await revokeMcpPaidCreditPack({
        provider: PROVIDER,
        orderId,
      });
      await updateMcpBillingPurchase({
        provider: PROVIDER,
        purchaseId,
        status: "refunded",
        orderId,
      });
      return sendJson(response, 200, {
        received: true,
        revoked: true,
      });
    }

    const successful =
      String(order?.status || "").toLowerCase() === "success" &&
      String(order?.detailedStatus || "").toLowerCase() === "paid" &&
      String(callback?.responseCode || "000") === "000" &&
      String(callback?.detailedResponseCode || "000") === "000";

    if (!successful) {
      await updateMcpBillingPurchase({
        provider: PROVIDER,
        purchaseId,
        status: "failed",
        orderId,
      });
      return sendJson(response, 200, {
        received: true,
        paid: false,
      });
    }

    const transaction = paymentTransaction(order);
    if (!transaction?.transactionId) {
      throw billingError("Geidea paid order has no successful Pay transaction.");
    }

    const grant = await grantMcpPaidCreditPack({
      provider: PROVIDER,
      transactionId: String(transaction.transactionId),
      orderId,
      subjectKey: String(purchase.subject_key),
      credits: Number(purchase.credits),
      amountMinor: Number(purchase.amount_minor),
      currency: String(purchase.currency),
    });
    await updateMcpBillingPurchase({
      provider: PROVIDER,
      purchaseId,
      status: "paid",
      orderId,
      transactionId: String(transaction.transactionId),
    });

    return sendJson(response, 200, {
      received: true,
      granted: true,
      revoked: Boolean(grant?.revoked),
    });
  } catch (error) {
    console.error("[billing] Geidea webhook failed", error?.message || error);
    return sendJson(response, 503, {
      error: "fulfillment_unavailable",
    });
  }
}
