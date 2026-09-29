import {
  createHash,
  createHmac,
  timingSafeEqual,
} from "node:crypto";
import {
  grantMcpPaidCreditPack,
  quotaSubject,
  revokeMcpPaidCreditPack,
} from "./usage.mjs";

const DEFAULT_PAYMOB_BASE = "https://accept.paymob.com";

function billingError(message) {
  return Object.assign(new Error(message), { code: -32030 });
}

function paymobBase() {
  const raw = String(
    process.env.PAYMOB_BASE_URL || DEFAULT_PAYMOB_BASE,
  ).replace(/\/$/, "");
  const url = new URL(raw);
  if (url.protocol !== "https:") {
    throw billingError("Paymob base URL must use HTTPS.");
  }
  return url.origin;
}

function paymobSecretKey() {
  const key = String(process.env.PAYMOB_SECRET_KEY || "").trim();
  if (!key) throw billingError("Paymob billing is not configured.");
  return key;
}

function paymobPublicKey() {
  const key = String(process.env.PAYMOB_PUBLIC_KEY || "").trim();
  if (!key) throw billingError("PAYMOB_PUBLIC_KEY is not configured.");
  return key;
}

function paymobHmacSecret() {
  const secret = String(process.env.PAYMOB_HMAC_SECRET || "").trim();
  if (!secret) throw billingError("PAYMOB_HMAC_SECRET is not configured.");
  return secret;
}

function packConfig() {
  const credits = Number(process.env.MCP_REQUEST_PACK_CREDITS || 0);
  const amountMinor = Number(
    process.env.MCP_REQUEST_PACK_AMOUNT_MINOR || 0,
  );
  const currency = String(
    process.env.MCP_REQUEST_PACK_CURRENCY || "EGP",
  ).toUpperCase();
  if (
    !Number.isSafeInteger(credits) ||
    credits < 1 ||
    credits > 1_000_000
  ) {
    throw billingError("MCP_REQUEST_PACK_CREDITS is not configured.");
  }
  if (
    !Number.isSafeInteger(amountMinor) ||
    amountMinor < 1 ||
    amountMinor > 1_000_000_000
  ) {
    throw billingError("MCP_REQUEST_PACK_AMOUNT_MINOR is not configured.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw billingError("MCP_REQUEST_PACK_CURRENCY is invalid.");
  }
  return { credits, amountMinor, currency };
}

export function paymobPaymentMethodIds() {
  const values = String(
    process.env.PAYMOB_PAYMENT_METHOD_IDS || "",
  )
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const ids = values.map((value) => Number(value));
  if (
    !ids.length ||
    ids.some(
      (value) => !Number.isSafeInteger(value) || value < 1,
    )
  ) {
    throw billingError(
      "PAYMOB_PAYMENT_METHOD_IDS must contain numeric Paymob integration IDs.",
    );
  }
  return ids;
}

function publicSite() {
  const raw = String(
    process.env.PUBLIC_SITE_URL || "https://medicinesupport.app",
  ).replace(/\/$/, "");
  const url = new URL(raw);
  if (url.protocol !== "https:") {
    throw billingError("PUBLIC_SITE_URL must use HTTPS for billing.");
  }
  return url.origin;
}

function mcpPublicUrl() {
  const raw = String(
    process.env.MCP_PUBLIC_URL || "https://mcp.medicinesupport.app",
  ).replace(/\/$/, "");
  const url = new URL(raw);
  if (url.protocol !== "https:") {
    throw billingError("MCP_PUBLIC_URL must use HTTPS for billing.");
  }
  return url.origin;
}

function subjectForUser(user) {
  if (!user?.userId) {
    throw Object.assign(
      new Error("Authentication required for MCP billing."),
      { code: -32001 },
    );
  }
  return quotaSubject({ userId: user.userId });
}

function splitName(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return {
    firstName: parts[0] || "MSH",
    lastName: parts.slice(1).join(" ") || "User",
  };
}

function normalizedPhone(value) {
  const phone = String(value || "").trim().replace(/[\s()-]/g, "");
  if (!/^\+?[0-9]{8,16}$/.test(phone)) {
    throw Object.assign(
      new Error(
        "A valid phone_number is required by the payment processor.",
      ),
      { code: -32602 },
    );
  }
  return phone.startsWith("+") ? phone : `+${phone}`;
}

function purchaseId(value) {
  const id = String(value || "").trim();
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(id)) {
    throw Object.assign(
      new Error(
        "purchase_id must be 16–80 letters, numbers, underscores or hyphens.",
      ),
      { code: -32602 },
    );
  }
  return id;
}

function urlFromEnv(name, fallback) {
  const raw = String(process.env[name] || fallback);
  const url = new URL(raw);
  if (url.protocol !== "https:") {
    throw billingError(`${name} must use HTTPS.`);
  }
  return url.toString();
}

export function buildPaymobIntentionBody(
  user,
  { phone_number, purchase_id } = {},
) {
  const subjectKey = subjectForUser(user);
  const phone = normalizedPhone(phone_number);
  const purchase = purchaseId(purchase_id);
  const { credits, amountMinor, currency } = packConfig();
  const { firstName, lastName } = splitName(user.name);
  const reference = `mcp_${createHash("sha256")
    .update(`${subjectKey}:${purchase}`)
    .digest("hex")
    .slice(0, 40)}`;

  return {
    subjectKey,
    purchaseId: purchase,
    config: { credits, amountMinor, currency },
    request: {
      amount: amountMinor,
      currency,
      payment_methods: paymobPaymentMethodIds(),
      items: [
        {
          name: "Medicine Support Hub MCP request pack",
          amount: amountMinor,
          description: `${credits} MCP requests`,
          quantity: 1,
        },
      ],
      billing_data: {
        apartment: "NA",
        first_name: firstName.slice(0, 64),
        last_name: lastName.slice(0, 64),
        street: "NA",
        building: "NA",
        phone_number: phone,
        city: "NA",
        country: "EG",
        email: String(user.email || "billing@medicinesupport.app").slice(
          0,
          254,
        ),
        floor: "NA",
        state: "NA",
        postal_code: "NA",
      },
      extras: {
        purpose: "mcp_request_pack",
        mcp_subject_key: subjectKey,
        mcp_credits: String(credits),
        mcp_amount_minor: String(amountMinor),
        mcp_currency: currency,
        purchase_id: purchase,
      },
      special_reference: reference,
      expiration: 3600,
      notification_url: urlFromEnv(
        "MCP_PAYMOB_NOTIFICATION_URL",
        `${mcpPublicUrl()}/billing/paymob-webhook`,
      ),
      redirection_url: urlFromEnv(
        "MCP_PAYMOB_RETURN_URL",
        `${publicSite()}/account?mcp=payment-returned`,
      ),
    },
  };
}

async function createPaymobIntention(body) {
  const response = await fetch(`${paymobBase()}/v1/intention/`, {
    method: "POST",
    headers: {
      Authorization: `Token ${paymobSecretKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { detail: text };
  }
  if (!response.ok) {
    throw billingError(
      String(data?.detail || data?.message || text || "Paymob checkout failed")
        .slice(0, 300),
    );
  }
  if (!data?.client_secret || !data?.id) {
    throw billingError("Paymob intention response is incomplete.");
  }
  return data;
}

export function paymobCheckoutUrl(clientSecret) {
  const url = new URL("/unifiedcheckout/", `${paymobBase()}/`);
  url.searchParams.set("publicKey", paymobPublicKey());
  url.searchParams.set("clientSecret", String(clientSecret));
  return url.toString();
}

export async function createMcpRequestPackCheckout(user, args = {}) {
  const { request, config, purchaseId: id } =
    buildPaymobIntentionBody(user, args);
  const intention = await createPaymobIntention(request);
  return {
    provider: "paymob",
    purpose: "mcp_request_pack",
    purchase_id: id,
    intention_id: intention.id,
    order_id: intention.intention_order_id || null,
    checkout_url: paymobCheckoutUrl(intention.client_secret),
    credits: config.credits,
    amount_minor: config.amountMinor,
    currency: config.currency,
    payment_methods:
      "Paymob Unified Checkout; enabled methods may include Google Pay, cards and mobile wallets according to merchant configuration.",
    note:
      "No credits are granted from this redirect. Credits are granted only after an HMAC-verified successful Paymob transaction callback.",
  };
}

function hmacValue(value) {
  if (value === true) return "true";
  if (value === false) return "false";
  if (value == null) return "";
  return String(value);
}

export function verifyPaymobTransactionHmac(
  obj,
  receivedHmac,
  secret = paymobHmacSecret(),
) {
  const source = obj?.source_data || {};
  const orderId =
    typeof obj?.order === "object" && obj.order
      ? obj.order.id
      : obj?.order;
  const fields = [
    obj?.amount_cents,
    obj?.created_at,
    obj?.currency,
    obj?.error_occured,
    obj?.has_parent_transaction,
    obj?.id,
    obj?.integration_id,
    obj?.is_3d_secure,
    obj?.is_auth,
    obj?.is_capture,
    obj?.is_refunded,
    obj?.is_standalone_payment,
    obj?.is_voided,
    orderId,
    obj?.owner,
    obj?.pending,
    source.pan,
    source.sub_type,
    source.type,
    obj?.success,
  ];
  if (fields.some((value) => value == null)) return false;

  const expected = createHmac("sha512", secret)
    .update(fields.map(hmacValue).join(""))
    .digest("hex");
  const received = String(receivedHmac || "").toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(received)) return false;
  return timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(received, "hex"),
  );
}

function callbackExtras(obj) {
  return (
    obj?.data?.payment_key_claims?.extra ||
    obj?.data?.payment_key_claims?.extras ||
    obj?.payment_key_claims?.extra ||
    {}
  );
}

function validatePackCallback(obj) {
  const extras = callbackExtras(obj);
  if (extras?.purpose !== "mcp_request_pack") return null;

  const { credits, amountMinor, currency } = packConfig();
  const subjectKey = String(extras.mcp_subject_key || "");
  if (!/^user:[0-9a-f]{64}$/.test(subjectKey)) {
    throw billingError("Paymob callback subject is invalid.");
  }
  if (
    Number(extras.mcp_credits) !== credits ||
    Number(extras.mcp_amount_minor) !== amountMinor ||
    String(extras.mcp_currency || "").toUpperCase() !== currency
  ) {
    throw billingError("Paymob callback pack metadata does not match server policy.");
  }
  if (
    Number(obj.amount_cents) !== amountMinor ||
    String(obj.currency || "").toUpperCase() !== currency
  ) {
    throw billingError("Paymob callback amount or currency mismatch.");
  }

  const allowedIds = new Set(
    paymobPaymentMethodIds().map((value) => String(value)),
  );
  if (!allowedIds.has(String(obj.integration_id))) {
    throw billingError("Paymob callback integration is not allowed.");
  }

  const transactionId = String(obj.id || "");
  const orderId = String(
    typeof obj.order === "object" && obj.order
      ? obj.order.id || ""
      : obj.order || "",
  );
  if (!transactionId || !orderId) {
    throw billingError("Paymob callback transaction/order ID is missing.");
  }
  return {
    subjectKey,
    credits,
    amountMinor,
    currency,
    transactionId,
    orderId,
  };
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
      throw billingError("Paymob callback body is too large.");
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

export async function handlePaymobWebhook(request, response) {
  if (request.method !== "POST") {
    return sendJson(response, 405, { error: "method_not_allowed" });
  }

  try {
    const url = new URL(request.url || "/", "https://mcp.invalid");
    const body = await readJsonBody(request);
    if (body?.type !== "TRANSACTION" || !body?.obj) {
      return sendJson(response, 200, {
        received: true,
        ignored: true,
      });
    }

    const hmac = url.searchParams.get("hmac");
    if (
      !verifyPaymobTransactionHmac(
        body.obj,
        hmac,
        paymobHmacSecret(),
      )
    ) {
      return sendJson(response, 400, { error: "invalid_hmac" });
    }

    const pack = validatePackCallback(body.obj);
    if (!pack) {
      return sendJson(response, 200, {
        received: true,
        ignored: true,
      });
    }

    const refunded =
      body.obj.is_refunded === true ||
      body.obj.is_voided === true ||
      body.obj.is_refund === true ||
      Number(body.obj.refunded_amount_cents || 0) > 0;

    if (refunded) {
      await revokeMcpPaidCreditPack({
        provider: "paymob",
        orderId: pack.orderId,
      });
      return sendJson(response, 200, {
        received: true,
        revoked: true,
      });
    }

    const successful =
      body.obj.success === true &&
      body.obj.pending === false &&
      body.obj.error_occured === false &&
      body.obj.is_voided !== true &&
      body.obj.is_refunded !== true;

    if (!successful) {
      return sendJson(response, 200, {
        received: true,
        paid: false,
      });
    }

    const grant = await grantMcpPaidCreditPack({
      provider: "paymob",
      transactionId: pack.transactionId,
      orderId: pack.orderId,
      subjectKey: pack.subjectKey,
      credits: pack.credits,
      amountMinor: pack.amountMinor,
      currency: pack.currency,
    });
    return sendJson(response, 200, {
      received: true,
      granted: true,
      revoked: Boolean(grant?.revoked),
    });
  } catch (error) {
    console.error("[billing] Paymob webhook failed", error?.message || error);
    return sendJson(response, 503, {
      error: "fulfillment_unavailable",
    });
  }
}
