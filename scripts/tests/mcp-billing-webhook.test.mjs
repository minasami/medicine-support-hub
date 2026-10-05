import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGeideaSessionBody,
  createMcpRequestPackCheckout,
  handleGeideaWebhook,
  signGeideaCallback,
  signGeideaSession,
  verifyGeideaCallbackSignature,
} from "../../apps/mcp-server/src/billing.mjs";

const ENV_KEYS = [
  "GEIDEA_API_BASE_URL",
  "GEIDEA_HPP_BASE_URL",
  "GEIDEA_MERCHANT_PUBLIC_KEY",
  "GEIDEA_API_PASSWORD",
  "GEIDEA_CALLBACK_SECRET",
  "MCP_REQUEST_PACK_CREDITS",
  "MCP_REQUEST_PACK_AMOUNT_MINOR",
  "MCP_REQUEST_PACK_CURRENCY",
  "MCP_PUBLIC_URL",
  "PUBLIC_SITE_URL",
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

const purchaseId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";
const transactionId = "33333333-3333-4333-8333-333333333333";
const subjectKey = "user:" + "a".repeat(64);

function configure() {
  process.env.GEIDEA_API_BASE_URL = "https://api.geidea.test";
  process.env.GEIDEA_HPP_BASE_URL = "https://hpp.geidea.test";
  process.env.GEIDEA_MERCHANT_PUBLIC_KEY = "merchant-public-key";
  process.env.GEIDEA_API_PASSWORD = "merchant-api-password";
  process.env.GEIDEA_CALLBACK_SECRET = "callback-secret-long-enough-123";
  process.env.MCP_REQUEST_PACK_CREDITS = "500";
  process.env.MCP_REQUEST_PACK_AMOUNT_MINOR = "9900";
  process.env.MCP_REQUEST_PACK_CURRENCY = "EGP";
  process.env.MCP_PUBLIC_URL = "https://mcp.example.test";
  process.env.PUBLIC_SITE_URL = "https://app.example.test";
  process.env.SUPABASE_URL = "https://ledger.example.test";
  delete process.env.VITE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-test";
}

function preserveEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
}

function responseCapture() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body ? JSON.parse(body) : null;
    },
  };
}

function paidOrder(overrides = {}) {
  return {
    orderId,
    amount: 99,
    currency: "EGP",
    status: "Success",
    detailedStatus: "Paid",
    merchantReferenceId: purchaseId,
    totalRefundedAmount: 0,
    refundStatus: null,
    transactions: [
      {
        transactionId,
        type: "Pay",
        status: "Success",
        amount: 99,
        currency: "EGP",
      },
    ],
    ...overrides,
  };
}


function signedCallback(overrides = {}) {
  const body = {
    amount: 99,
    currency: "EGP",
    orderId,
    status: "Success",
    merchantReferenceId: purchaseId,
    timeStamp: "2026/09/29 14:30:00",
    responseCode: "000",
    responseMessage: "Success",
    detailedResponseCode: "000",
    detailedResponseMessage: "The operation was successful",
    ...overrides,
  };
  body.signature = signGeideaCallback({
    amount: body.amount,
    currency: body.currency,
    orderId: body.orderId,
    status: body.status,
    merchantReferenceId: body.merchantReferenceId,
    timestamp: body.timeStamp,
  });
  return body;
}

function purchase(overrides = {}) {
  return {
    purchase_id: purchaseId,
    provider: "geidea",
    subject_key: subjectKey,
    credits: 500,
    amount_minor: 9900,
    currency: "EGP",
    status: "pending",
    ...overrides,
  };
}

test("Geidea request pack is server-priced and provider reference is an opaque UUID", () => {
  const previous = preserveEnv();
  configure();
  try {
    const { request, config, subjectKey: hashed } =
      buildGeideaSessionBody(
        {
          userId: "appwrite-user-123",
          email: "buyer@example.test",
          name: "Mina Sami",
        },
        { language: "ar" },
        purchaseId,
      );

    assert.equal(config.credits, 500);
    assert.equal(config.amountMinor, 9900);
    assert.equal(config.currency, "EGP");
    assert.equal(request.amount, 99);
    assert.equal(request.currency, "EGP");
    assert.equal(request.merchantReferenceId, purchaseId);
    assert.equal(request.language, "ar");
    assert.equal(request.metadata.purpose, "mcp_request_pack");
    assert.equal(
      request.callbackUrl,
      "https://mcp.example.test/billing/geidea-webhook",
    );
    assert.match(hashed, /^user:[0-9a-f]{64}$/);
    assert.ok(!request.merchantReferenceId.includes("appwrite-user-123"));
    assert.ok(!JSON.stringify(request.metadata).includes("appwrite-user-123"));
    assert.equal(
      request.signature,
      signGeideaSession({
        amount: request.amount,
        currency: request.currency,
        merchantReferenceId: request.merchantReferenceId,
        timestamp: request.timestamp,
      }),
    );
  } finally {
    restoreEnv(previous);
  }
});

test("Geidea callback signature follows the documented signed field order", () => {
  const previous = preserveEnv();
  configure();
  try {
    const body = signedCallback();
    assert.equal(
      body.signature,
      "TVfQ286vXxUdn95FEScxzw8SLhII9yfr6mNOd13SrOA=",
    );
    assert.equal(verifyGeideaCallbackSignature(body), true);
    assert.equal(
      verifyGeideaCallbackSignature({ ...body, amount: 100 }),
      false,
    );
  } finally {
    restoreEnv(previous);
  }
});

test("Geidea checkout registers purchase before provider session creation", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];

  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({
      url: href,
      method: init.method || "GET",
      body: init.body ? JSON.parse(init.body) : null,
      headers: init.headers || {},
    });

    if (href.endsWith("/rest/v1/rpc/register_mcp_billing_purchase")) {
      return new Response(JSON.stringify({ registered: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (href === "https://api.geidea.test/payment-intent/api/v2/direct/session") {
      return new Response(
        JSON.stringify({
          session: {
            id: "session-geidea-123",
            status: "Initiated",
          },
          responseCode: "000",
          detailedResponseCode: "000",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    }
    throw new Error("unexpected fetch " + href);
  };

  try {
    const result = await createMcpRequestPackCheckout(
      {
        userId: "appwrite-user-123",
        email: "buyer@example.test",
        name: "Mina Sami",
      },
      { language: "en" },
    );

    assert.equal(calls[0].url.endsWith("/register_mcp_billing_purchase"), true);
    assert.equal(calls[0].body.p_provider, "geidea");
    assert.match(
      calls[0].body.p_subject_key,
      /^user:[0-9a-f]{64}$/,
    );
    assert.equal(calls[0].body.p_credits, 500);
    assert.equal(calls[0].body.p_amount_minor, 9900);
    assert.equal(calls[1].url, "https://api.geidea.test/payment-intent/api/v2/direct/session");
    assert.match(calls[1].headers.Authorization, /^Basic /);
    assert.equal(result.provider, "geidea");
    assert.equal(result.credits, 500);
    assert.equal(result.amount_minor, 9900);
    assert.equal(
      result.checkout_url,
      "https://hpp.geidea.test/hpp/checkout/?session-geidea-123",
    );
    assert.match(result.google_pay, /enabled/i);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("Geidea webhook rejects the wrong callback secret before provider or ledger access", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("unexpected fetch");
  };

  try {
    const req = {
      method: "POST",
      url: "/billing/geidea-webhook",
      headers: { "x-msh-callback-secret": "wrong-secret" },
      body: { order: { orderId } },
    };
    const res = responseCapture();
    await handleGeideaWebhook(req, res);
    assert.equal(res.status, 401);
    assert.equal(res.body.error, "invalid_callback_secret");
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("Geidea webhook rejects an invalid callback signature before provider or ledger access", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("unexpected fetch");
  };

  try {
    const body = signedCallback();
    body.signature = "invalid-signature";
    const res = responseCapture();
    await handleGeideaWebhook(
      {
        method: "POST",
        url: "/billing/geidea-webhook",
        headers: {
          "x-msh-callback-secret": process.env.GEIDEA_CALLBACK_SECRET,
        },
        body,
      },
      res,
    );
    assert.equal(res.status, 401);
    assert.equal(res.body.error, "invalid_callback_signature");
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("successful Geidea callback re-fetches authoritative order before granting credits", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];

  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: href, body, method: init.method || "GET" });

    if (href === `https://api.geidea.test/pgw/api/v1/direct/order/${orderId}`) {
      return new Response(JSON.stringify({ order: paidOrder() }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (href.endsWith("/rest/v1/rpc/get_mcp_billing_purchase")) {
      return new Response(JSON.stringify(purchase()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (href.endsWith("/rest/v1/rpc/grant_mcp_paid_credit_pack")) {
      return new Response(JSON.stringify({ received: true, revoked: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (href.endsWith("/rest/v1/rpc/update_mcp_billing_purchase")) {
      return new Response(JSON.stringify({ purchase_id: purchaseId, status: "paid" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error("unexpected fetch " + href);
  };

  try {
    const req = {
      method: "POST",
      url: "/billing/geidea-webhook",
      headers: {
        "x-msh-callback-secret": process.env.GEIDEA_CALLBACK_SECRET,
      },
      body: signedCallback(),
    };
    const res = responseCapture();
    await handleGeideaWebhook(req, res);

    assert.equal(res.status, 200);
    assert.equal(res.body.granted, true);
    assert.equal(calls[0].url.includes("/pgw/api/v1/direct/order/"), true);
    const grantCall = calls.find((call) =>
      call.url.endsWith("/grant_mcp_paid_credit_pack"),
    );
    assert.deepEqual(grantCall.body, {
      p_provider: "geidea",
      p_transaction_id: transactionId,
      p_order_id: orderId,
      p_subject_key: subjectKey,
      p_credits: 500,
      p_amount_minor: 9900,
      p_currency: "EGP",
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("Geidea amount mismatch cannot grant credits", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];

  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push(href);
    if (href === `https://api.geidea.test/pgw/api/v1/direct/order/${orderId}`) {
      return new Response(
        JSON.stringify({ order: paidOrder({ amount: 100 }) }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (href.endsWith("/rest/v1/rpc/get_mcp_billing_purchase")) {
      return new Response(JSON.stringify(purchase()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error("unexpected fetch " + href);
  };

  try {
    const res = responseCapture();
    await handleGeideaWebhook(
      {
        method: "POST",
        url: "/billing/geidea-webhook",
        headers: {
          "x-msh-callback-secret": process.env.GEIDEA_CALLBACK_SECRET,
        },
        body: signedCallback(),
      },
      res,
    );
    assert.equal(res.status, 503);
    assert.equal(
      calls.some((url) => url.endsWith("/grant_mcp_paid_credit_pack")),
      false,
    );
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("refunded Geidea order revokes remaining pack credits", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];

  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: href, body });
    if (href === `https://api.geidea.test/pgw/api/v1/direct/order/${orderId}`) {
      return new Response(
        JSON.stringify({
          order: paidOrder({
            totalRefundedAmount: 99,
            refundStatus: "Refunded",
          }),
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (href.endsWith("/rest/v1/rpc/get_mcp_billing_purchase")) {
      return new Response(JSON.stringify(purchase({ status: "paid" })), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (href.endsWith("/rest/v1/rpc/revoke_mcp_paid_credit_pack")) {
      return new Response(JSON.stringify({ received: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (href.endsWith("/rest/v1/rpc/update_mcp_billing_purchase")) {
      return new Response(JSON.stringify({ purchase_id: purchaseId, status: "refunded" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error("unexpected fetch " + href);
  };

  try {
    const res = responseCapture();
    await handleGeideaWebhook(
      {
        method: "POST",
        url: "/billing/geidea-webhook",
        headers: {
          "x-msh-callback-secret": process.env.GEIDEA_CALLBACK_SECRET,
        },
        body: signedCallback(),
      },
      res,
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.revoked, true);
    const revokeCall = calls.find((call) =>
      call.url.endsWith("/revoke_mcp_paid_credit_pack"),
    );
    assert.deepEqual(revokeCall.body, {
      p_provider: "geidea",
      p_order_id: orderId,
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});
