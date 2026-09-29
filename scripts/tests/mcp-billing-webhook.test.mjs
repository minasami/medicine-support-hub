import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import {
  buildPaymobIntentionBody,
  createMcpRequestPackCheckout,
  handlePaymobWebhook,
  verifyPaymobTransactionHmac,
} from "../../apps/mcp-server/src/billing.mjs";

const ENV_KEYS = [
  "PAYMOB_BASE_URL",
  "PAYMOB_SECRET_KEY",
  "PAYMOB_PUBLIC_KEY",
  "PAYMOB_HMAC_SECRET",
  "PAYMOB_PAYMENT_METHOD_IDS",
  "MCP_REQUEST_PACK_CREDITS",
  "MCP_REQUEST_PACK_AMOUNT_MINOR",
  "MCP_REQUEST_PACK_CURRENCY",
  "MCP_PUBLIC_URL",
  "PUBLIC_SITE_URL",
  "SUPABASE_URL",
  "VITE_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

function configure() {
  process.env.PAYMOB_BASE_URL = "https://accept.paymob.test";
  process.env.PAYMOB_SECRET_KEY = "sk_test_secret";
  process.env.PAYMOB_PUBLIC_KEY = "pk_test_public";
  process.env.PAYMOB_HMAC_SECRET = "hmac-test-secret";
  process.env.PAYMOB_PAYMENT_METHOD_IDS = "101,202";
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

function transaction(overrides = {}) {
  return {
    amount_cents: 9900,
    created_at: "2026-09-29T06:00:00.000000",
    currency: "EGP",
    error_occured: false,
    has_parent_transaction: false,
    id: 123456789,
    integration_id: 101,
    is_3d_secure: true,
    is_auth: false,
    is_capture: false,
    is_refunded: false,
    is_standalone_payment: true,
    is_voided: false,
    order: { id: 777 },
    owner: 321,
    pending: false,
    source_data: {
      pan: "2346",
      sub_type: "MasterCard",
      type: "card",
    },
    success: true,
    refunded_amount_cents: 0,
    data: {
      payment_key_claims: {
        extra: {
          purpose: "mcp_request_pack",
          mcp_subject_key: "user:" + "a".repeat(64),
          mcp_credits: "500",
          mcp_amount_minor: "9900",
          mcp_currency: "EGP",
          purchase_id: "purchase_reference_1234",
        },
      },
    },
    ...overrides,
  };
}

function sign(obj, secret = process.env.PAYMOB_HMAC_SECRET) {
  const source = obj.source_data;
  const values = [
    obj.amount_cents,
    obj.created_at,
    obj.currency,
    obj.error_occured,
    obj.has_parent_transaction,
    obj.id,
    obj.integration_id,
    obj.is_3d_secure,
    obj.is_auth,
    obj.is_capture,
    obj.is_refunded,
    obj.is_standalone_payment,
    obj.is_voided,
    obj.order.id,
    obj.owner,
    obj.pending,
    source.pan,
    source.sub_type,
    source.type,
    obj.success,
  ];
  return createHmac("sha512", secret)
    .update(values.map(String).join(""))
    .digest("hex");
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

test("Paymob request pack is server-priced and carries only hashed MCP subject metadata", () => {
  const previous = preserveEnv();
  configure();
  try {
    const { request, config, subjectKey } = buildPaymobIntentionBody(
      {
        userId: "appwrite-user-123",
        email: "buyer@example.test",
        name: "Mina Sami",
      },
      {
        phone_number: "+201001234567",
        purchase_id: "purchase_reference_1234",
      },
    );

    assert.equal(config.credits, 500);
    assert.equal(config.amountMinor, 9900);
    assert.equal(config.currency, "EGP");
    assert.deepEqual(request.payment_methods, [101, 202]);
    assert.equal(request.extras.mcp_subject_key, subjectKey);
    assert.match(subjectKey, /^user:[0-9a-f]{64}$/);
    assert.equal(request.extras.mcp_credits, "500");
    assert.equal(request.amount, 9900);
    assert.equal(request.currency, "EGP");
    assert.equal(
      request.notification_url,
      "https://mcp.example.test/billing/paymob-webhook",
    );
    assert.ok(!JSON.stringify(request.extras).includes("appwrite-user-123"));
  } finally {
    restoreEnv(previous);
  }
});

test("Paymob checkout uses Unified Checkout and never grants from the redirect response", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  let requested = null;
  globalThis.fetch = async (url, init) => {
    requested = {
      url: String(url),
      headers: init.headers,
      body: JSON.parse(init.body),
    };
    return new Response(
      JSON.stringify({
        id: "pi_test_123",
        intention_order_id: 777,
        client_secret: "egy_csk_test_abc",
      }),
      {
        status: 201,
        headers: { "Content-Type": "application/json" },
      },
    );
  };

  try {
    const result = await createMcpRequestPackCheckout(
      {
        userId: "appwrite-user-123",
        email: "buyer@example.test",
        name: "Mina Sami",
      },
      {
        phone_number: "+201001234567",
        purchase_id: "purchase_reference_1234",
      },
    );
    assert.equal(
      requested.url,
      "https://accept.paymob.test/v1/intention/",
    );
    assert.equal(
      requested.headers.Authorization,
      "Token sk_test_secret",
    );
    assert.match(
      result.checkout_url,
      /^https:\/\/accept\.paymob\.test\/unifiedcheckout\//,
    );
    assert.equal(result.credits, 500);
    assert.match(result.note, /HMAC-verified successful Paymob/);
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("Paymob transaction HMAC rejects tampering", () => {
  const previous = preserveEnv();
  configure();
  try {
    const obj = transaction();
    const hmac = sign(obj);
    assert.equal(
      verifyPaymobTransactionHmac(
        obj,
        hmac,
        process.env.PAYMOB_HMAC_SECRET,
      ),
      true,
    );
    assert.equal(
      verifyPaymobTransactionHmac(
        { ...obj, amount_cents: 9901 },
        hmac,
        process.env.PAYMOB_HMAC_SECRET,
      ),
      false,
    );
  } finally {
    restoreEnv(previous);
  }
});

test("successful Paymob callback grants exactly one provider transaction pack", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      body: JSON.parse(init.body),
    });
    return new Response(JSON.stringify({ received: true, revoked: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const obj = transaction();
    const hmac = sign(obj);
    const req = {
      method: "POST",
      url: `/billing/paymob-webhook?hmac=${hmac}`,
      body: { type: "TRANSACTION", obj },
    };
    const res = responseCapture();
    await handlePaymobWebhook(req, res);

    assert.equal(res.status, 200);
    assert.equal(res.body.granted, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /grant_mcp_paid_credit_pack$/);
    assert.deepEqual(calls[0].body, {
      p_provider: "paymob",
      p_transaction_id: "123456789",
      p_order_id: "777",
      p_subject_key: "user:" + "a".repeat(64),
      p_credits: 500,
      p_amount_minor: 9900,
      p_currency: "EGP",
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});

test("refund callback revokes the pack instead of granting credits", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({
      url: String(url),
      body: JSON.parse(init.body),
    });
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const obj = transaction({
      is_refunded: true,
      refunded_amount_cents: 9900,
    });
    const hmac = sign(obj);
    const req = {
      method: "POST",
      url: `/billing/paymob-webhook?hmac=${hmac}`,
      body: { type: "TRANSACTION", obj },
    };
    const res = responseCapture();
    await handlePaymobWebhook(req, res);

    assert.equal(res.status, 200);
    assert.equal(res.body.revoked, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /revoke_mcp_paid_credit_pack$/);
    assert.deepEqual(calls[0].body, {
      p_provider: "paymob",
      p_order_id: "777",
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});


test("refund of a child transaction revokes the signed Paymob order, not the child transaction id", async () => {
  const previous = preserveEnv();
  const originalFetch = globalThis.fetch;
  configure();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const obj = transaction({
      id: 987654321,
      has_parent_transaction: true,
      parent_transaction: 123456789,
      is_refunded: true,
      refunded_amount_cents: 9900,
    });
    const hmac = sign(obj);
    const res = responseCapture();
    await handlePaymobWebhook(
      {
        method: "POST",
        url: `/billing/paymob-webhook?hmac=${hmac}`,
        body: { type: "TRANSACTION", obj },
      },
      res,
    );

    assert.equal(res.status, 200);
    assert.equal(res.body.revoked, true);
    assert.deepEqual(calls[0].body, {
      p_provider: "paymob",
      p_order_id: "777",
    });
  } finally {
    globalThis.fetch = originalFetch;
    restoreEnv(previous);
  }
});
