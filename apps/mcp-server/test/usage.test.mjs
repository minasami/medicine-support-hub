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
import { buildMcpCheckoutForm } from "../src/billing.mjs";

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

test("MCP Stripe checkout metadata contains only the hashed subject key", () => {
  const previous = process.env.MCP_PRO_STRIPE_PRICE_ID;
  process.env.MCP_PRO_STRIPE_PRICE_ID = "price_test_mcp_pro";
  try {
    const subject = quotaSubject({ userId: "appwrite-user-123" });
    const form = buildMcpCheckoutForm(subject);
    assert.equal(form.get("mode"), "subscription");
    assert.equal(form.get("line_items[0][price]"), "price_test_mcp_pro");
    assert.equal(form.get("metadata[mcp_subject_key]"), subject);
    assert.equal(form.get("subscription_data[metadata][mcp_subject_key]"), subject);
    assert.equal(form.get("metadata[subscription_code]"), "mcp_pro");
    const serialized = form.toString();
    assert.ok(!serialized.includes("appwrite-user-123"));
  } finally {
    if (previous == null) delete process.env.MCP_PRO_STRIPE_PRICE_ID;
    else process.env.MCP_PRO_STRIPE_PRICE_ID = previous;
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
