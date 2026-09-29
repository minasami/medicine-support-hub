import assert from "node:assert/strict";
import test from "node:test";
import {
  appwriteReadUnits,
  consumeMcpQuota,
  currentMcpUsageSubject,
  meteredMcpAppwriteFetch,
  quotaSubject,
  withMcpUsageContext,
} from "../src/usage.mjs";
import { buildGeideaSessionBody, signGeideaSession } from "../src/billing.mjs";

test("quota subjects are stable, scoped, and do not expose raw identifiers", () => {
  const a = quotaSubject({ userId: "user-123" });
  const b = quotaSubject({ userId: "user-123" });
  assert.equal(a, b);
  assert.match(a, /^user:[0-9a-f]{64}$/);
  assert.ok(!a.includes("user-123"));
  assert.match(quotaSubject({ ip: "203.0.113.8" }), /^anon:[0-9a-f]{64}$/);
});

test("Appwrite read units follow rows returned", () => {
  assert.equal(appwriteReadUnits("getDocument", { $id: "x" }), 1);
  assert.equal(appwriteReadUnits("listDocuments", { documents: [{}, {}] }), 2);
  assert.equal(appwriteReadUnits("listDocuments", { documents: [] }), 1);
});

test("MCP Geidea session keeps user identity out of the provider reference", () => {
  const previous = Object.fromEntries(
    [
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
    ].map((key) => [key, process.env[key]]),
  );
  Object.assign(process.env, {
    GEIDEA_API_BASE_URL: "https://api.geidea.test",
    GEIDEA_HPP_BASE_URL: "https://hpp.geidea.test",
    GEIDEA_MERCHANT_PUBLIC_KEY: "merchant-public-key",
    GEIDEA_API_PASSWORD: "merchant-api-password",
    GEIDEA_CALLBACK_SECRET: "callback-secret-long-enough-123",
    MCP_REQUEST_PACK_CREDITS: "500",
    MCP_REQUEST_PACK_AMOUNT_MINOR: "9900",
    MCP_REQUEST_PACK_CURRENCY: "EGP",
    MCP_PUBLIC_URL: "https://mcp.example.test",
    PUBLIC_SITE_URL: "https://app.example.test",
  });
  try {
    const purchaseId = "11111111-1111-4111-8111-111111111111";
    const { request, subjectKey, config } = buildGeideaSessionBody(
      {
        userId: "appwrite-user-123",
        email: "buyer@example.test",
        name: "Mina Sami",
      },
      { language: "ar" },
      purchaseId,
    );

    assert.equal(request.merchantReferenceId, purchaseId);
    assert.equal(request.amount, 99);
    assert.equal(request.currency, "EGP");
    assert.equal(request.language, "ar");
    assert.equal(config.credits, 500);
    assert.match(subjectKey, /^user:[0-9a-f]{64}$/);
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
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("request-local MCP usage context carries only the hashed quota subject", async () => {
  const subject = quotaSubject({ userId: "context-user-456" });
  assert.equal(currentMcpUsageSubject(), "");
  await withMcpUsageContext(subject, "request-1", "test_tool", async () => {
    await Promise.resolve();
    assert.equal(currentMcpUsageSubject(), subject);
    assert.ok(!currentMcpUsageSubject().includes("context-user-456"));
  });
  assert.equal(currentMcpUsageSubject(), "");
});


test("enforcement fails closed when durable quota storage is unavailable", async () => {
  const previous = {
    enforce: process.env.MCP_QUOTA_ENFORCEMENT_ENABLED,
    url: process.env.SUPABASE_URL,
    viteUrl: process.env.VITE_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const originalFetch = globalThis.fetch;
  process.env.MCP_QUOTA_ENFORCEMENT_ENABLED = "true";
  process.env.SUPABASE_URL = "https://ledger.test";
  delete process.env.VITE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  globalThis.fetch = async () => {
    throw new Error("ledger offline");
  };
  try {
    const result = await consumeMcpQuota(quotaSubject({ userId: "fail-closed-user" }));
    assert.equal(result.allowed, false);
    assert.equal(result.reason, "usage_meter_unavailable");
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries({
      MCP_QUOTA_ENFORCEMENT_ENABLED: previous.enforce,
      SUPABASE_URL: previous.url,
      VITE_SUPABASE_URL: previous.viteUrl,
      SUPABASE_SERVICE_ROLE_KEY: previous.key,
    })) {
      if (value == null) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("Appwrite GET reserves the query bound before the database request", async () => {
  const previous = {
    enforce: process.env.MCP_QUOTA_ENFORCEMENT_ENABLED,
    url: process.env.SUPABASE_URL,
    viteUrl: process.env.VITE_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const originalFetch = globalThis.fetch;
  process.env.MCP_QUOTA_ENFORCEMENT_ENABLED = "false";
  process.env.SUPABASE_URL = "https://ledger.test";
  delete process.env.VITE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";

  const reservations = [];
  let appwriteCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const text = String(url);
    if (text.includes("/rest/v1/rpc/reserve_mcp_appwrite_read")) {
      reservations.push(JSON.parse(init.body));
      return new Response(
        JSON.stringify([{ within_budget: true, reserved_read_units: 40, read_limit: 100000 }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    appwriteCalls += 1;
    return new Response(JSON.stringify({ documents: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const subject = quotaSubject({ userId: "reserve-user" });
  try {
    await withMcpUsageContext(subject, "11111111-1111-4111-8111-111111111111", "search_medicines", async () => {
      const q = encodeURIComponent(JSON.stringify({ method: "limit", values: [40] }));
      const response = await meteredMcpAppwriteFetch(
        `https://appwrite.test/v1/databases/db/collections/medicines/documents?queries[]=${q}`,
      );
      assert.equal(response.ok, true);
    });
    assert.equal(appwriteCalls, 1);
    assert.equal(reservations.length, 1);
    assert.equal(reservations[0].p_units, 40);
    assert.equal(reservations[0].p_tool, "search_medicines");
    assert.equal(reservations[0].p_subject_key, subject);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries({
      MCP_QUOTA_ENFORCEMENT_ENABLED: previous.enforce,
      SUPABASE_URL: previous.url,
      VITE_SUPABASE_URL: previous.viteUrl,
      SUPABASE_SERVICE_ROLE_KEY: previous.key,
    })) {
      if (value == null) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("per-tool read ceiling blocks before Appwrite even in shadow mode", async () => {
  const previous = {
    enforce: process.env.MCP_QUOTA_ENFORCEMENT_ENABLED,
    max: process.env.MCP_MAX_RESERVED_READ_UNITS_PER_TOOL,
  };
  const originalFetch = globalThis.fetch;
  process.env.MCP_QUOTA_ENFORCEMENT_ENABLED = "false";
  process.env.MCP_MAX_RESERVED_READ_UNITS_PER_TOOL = "5";
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response("{}", { status: 200 });
  };
  try {
    await assert.rejects(
      withMcpUsageContext(
        quotaSubject({ userId: "hard-ceiling" }),
        "22222222-2222-4222-8222-222222222222",
        "search_medicines",
        async () => {
          const q = encodeURIComponent(JSON.stringify({ method: "limit", values: [6] }));
          await meteredMcpAppwriteFetch(
            `https://appwrite.test/v1/databases/db/collections/medicines/documents?queries[]=${q}`,
          );
        },
      ),
      (error) => error?.data?.error === "tool_read_budget_exceeded",
    );
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous.enforce == null) delete process.env.MCP_QUOTA_ENFORCEMENT_ENABLED;
    else process.env.MCP_QUOTA_ENFORCEMENT_ENABLED = previous.enforce;
    if (previous.max == null) delete process.env.MCP_MAX_RESERVED_READ_UNITS_PER_TOOL;
    else process.env.MCP_MAX_RESERVED_READ_UNITS_PER_TOOL = previous.max;
  }
});


test("Appwrite 429 stops a metered tool before fallback reads", async () => {
  const previous = {
    enforce: process.env.MCP_QUOTA_ENFORCEMENT_ENABLED,
    url: process.env.SUPABASE_URL,
    viteUrl: process.env.VITE_SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  const originalFetch = globalThis.fetch;
  process.env.MCP_QUOTA_ENFORCEMENT_ENABLED = "false";
  process.env.SUPABASE_URL = "https://ledger.test";
  delete process.env.VITE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";

  let appwriteCalls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const text = String(url);
    if (text.includes("/rest/v1/rpc/reserve_mcp_appwrite_read")) {
      return new Response(
        JSON.stringify([{ within_budget: true, reserved_read_units: 1, read_limit: 100000 }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    appwriteCalls += 1;
    return new Response(JSON.stringify({ message: "rate limited" }), {
      status: 429,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await assert.rejects(
      withMcpUsageContext(
        quotaSubject({ userId: "rate-limited-user" }),
        "33333333-3333-4333-8333-333333333333",
        "search_medicines",
        async () => {
          const q = encodeURIComponent(
            JSON.stringify({ method: "limit", values: [1] }),
          );
          await meteredMcpAppwriteFetch(
            `https://appwrite.test/v1/databases/db/collections/medicines/documents?queries[]=${q}`,
          );
        },
      ),
      (error) =>
        error?.data?.error === "upstream_unavailable" &&
        error?.data?.upstream_status === 429,
    );
    assert.equal(appwriteCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of Object.entries({
      MCP_QUOTA_ENFORCEMENT_ENABLED: previous.enforce,
      SUPABASE_URL: previous.url,
      VITE_SUPABASE_URL: previous.viteUrl,
      SUPABASE_SERVICE_ROLE_KEY: previous.key,
    })) {
      if (value == null) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
