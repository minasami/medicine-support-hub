import assert from "node:assert/strict";
import test from "node:test";
import { handleRpc } from "../src/rpc.mjs";
import { callTool } from "../src/tools.mjs";
import { quotaSubject } from "../src/usage.mjs";

test("RPC rejects oversized and nested batches before execution", async () => {
  const oversized = Array.from({ length: 11 }, (_, id) => ({
    jsonrpc: "2.0",
    id,
    method: "ping",
  }));
  const result = await handleRpc(oversized);
  assert.equal(result.error.code, -32600);

  const nested = await handleRpc([[{ jsonrpc: "2.0", id: 1, method: "ping" }]]);
  assert.equal(nested.error.code, -32600);
});

test("tool-call notifications never execute billable tools", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("unexpected network");
  };
  try {
    const result = await handleRpc(
      {
        jsonrpc: "2.0",
        method: "tools/call",
        params: { name: "search_medicines", arguments: { query: "test" } },
      },
      { usageSubject: quotaSubject({ userId: "notification-user" }) },
    );
    assert.equal(result, null);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("oversized estimate fan-out is rejected before database work", async () => {
  await assert.rejects(
    callTool("estimate_cost", {
      lines: Array.from({ length: 21 }, () => ({ query: "x", quantity: 1 })),
    }),
    (error) => error?.code === -32602,
  );
});

test("durable admission denial blocks before monthly quota or Appwrite", async () => {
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

  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push(String(url));
    if (String(url).includes("/rpc/admit_mcp_request_guard")) {
      return new Response(
        JSON.stringify([
          {
            within_limits: false,
            reason: "platform_request_budget_exceeded",
            burst_count: 3,
            global_count: 5001,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error("unexpected downstream request");
  };

  try {
    const result = await handleRpc(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "get_disclaimer", arguments: {} },
      },
      { usageSubject: quotaSubject({ userId: "budget-user" }) },
    );
    assert.equal(
      result.error.data.error,
      "platform_request_budget_exceeded",
    );
    assert.equal(requests.length, 1);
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
