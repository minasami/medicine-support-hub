/**
 * Offline protocol tests for MCP spec 2025-11-25 support.
 * Run: node --test apps/mcp-server/scripts/test-protocol.mjs
 * Uses only local tools (no Appwrite network calls, no writes).
 */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  handleHttp,
  handleRpc,
  negotiateProtocolVersion,
  originAllowed,
  PROTOCOL_VERSIONS,
  LATEST_PROTOCOL_VERSION,
} from "../src/rpc.mjs";

async function withServer(fn) {
  const server = http.createServer((req, res) => handleHttp(req, res));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const post = (base, body, headers = {}) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });

function parseSse(text) {
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(line.slice(5));
}

test("supports 2025-11-25 as the latest version", () => {
  assert.equal(LATEST_PROTOCOL_VERSION, "2025-11-25");
  assert.deepEqual(PROTOCOL_VERSIONS, ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
});

test("negotiation echoes supported versions and falls back to latest", () => {
  for (const v of PROTOCOL_VERSIONS) assert.equal(negotiateProtocolVersion(v), v);
  assert.equal(negotiateProtocolVersion("2099-01-01"), "2025-11-25");
  assert.equal(negotiateProtocolVersion(undefined), "2025-11-25");
});

test("initialize over Streamable HTTP (SSE) negotiates 2025-11-25", async () => {
  await withServer(async (base) => {
    const res = await post(base, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "0" } },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    const msg = parseSse(await res.text());
    assert.equal(msg.result.protocolVersion, "2025-11-25");
    assert.equal(msg.result.serverInfo.name, "medicine-support-hub");
    assert.equal(typeof msg.result.serverInfo.description, "string");
    assert.ok(res.headers.get("mcp-session-id"));
  });
});

test("older clients still negotiate 2025-03-26", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
  assert.equal(out.result.protocolVersion, "2025-03-26");
});

test("MCP-Protocol-Version header: supported passes, unsupported is 400, absent is allowed", async () => {
  await withServer(async (base) => {
    const ok = await post(base, { jsonrpc: "2.0", id: 2, method: "ping" }, { "mcp-protocol-version": "2025-11-25", accept: "application/json" });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).result, {});
    const bad = await post(base, { jsonrpc: "2.0", id: 3, method: "ping" }, { "mcp-protocol-version": "1999-01-01" });
    assert.equal(bad.status, 400);
    const none = await post(base, { jsonrpc: "2.0", id: 4, method: "ping" }, { accept: "application/json" });
    assert.equal(none.status, 200);
  });
});

test("notifications/initialized returns 202 with no body", async () => {
  await withServer(async (base) => {
    const res = await post(base, { jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-protocol-version": "2025-11-25" });
    assert.equal(res.status, 202);
    assert.equal(await res.text(), "");
  });
});

test("tools/list exposes top-level title and keeps annotations", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 5, method: "tools/list" });
  const search = out.result.tools.find((t) => t.name === "search_medicines");
  assert.equal(search.title, "Search medicines");
  assert.equal(search.annotations.readOnlyHint, true);
  for (const t of out.result.tools) assert.match(t.name, /^[A-Za-z0-9_.-]{1,128}$/, `tool name guidance (SEP-986): ${t.name}`);
});

test("logging/setLevel is accepted (logging capability is advertised)", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 11, method: "logging/setLevel", params: { level: "info" } });
  assert.deepEqual(out.result, {});
});

test("unknown tool is a JSON-RPC -32602 protocol error", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope", arguments: {} } });
  assert.equal(out.error.code, -32602);
  assert.match(out.error.message, /Unknown tool/);
});

test("tool input validation failures are tool execution errors (isError), not protocol errors", async () => {
  const fakeAuth = { user: { userId: "test-user" } };
  const out = await handleRpc(
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "submit_support_request", arguments: {} } },
    fakeAuth,
  );
  assert.equal(out.error, undefined);
  assert.equal(out.result.isError, true);
  assert.match(out.result.content[0].text, /medicine_summary is required/);
});

test("local tool call still returns structuredContent + text", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "get_disclaimer", arguments: {} } });
  assert.ok(out.result.structuredContent.disclaimer_en);
  assert.equal(out.result.content[0].type, "text");
  assert.equal(out.result.isError, undefined);
});

test("Origin allowlist is opt-in; invalid Origin gets 403 when configured", async () => {
  assert.equal(originAllowed("https://evil.example", undefined), true);
  assert.equal(originAllowed(undefined, "https://a.example"), true);
  assert.equal(originAllowed("https://a.example", "https://a.example,https://b.example"), true);
  assert.equal(originAllowed("https://evil.example", "https://a.example"), false);
  process.env.MCP_ALLOWED_ORIGINS = "https://medicinesupport.app";
  try {
    await withServer(async (base) => {
      const res = await post(base, { jsonrpc: "2.0", id: 9, method: "ping" }, { origin: "https://evil.example" });
      assert.equal(res.status, 403);
      const okRes = await post(base, { jsonrpc: "2.0", id: 10, method: "ping" }, { origin: "https://medicinesupport.app", accept: "application/json" });
      assert.equal(okRes.status, 200);
    });
  } finally {
    delete process.env.MCP_ALLOWED_ORIGINS;
  }
});

test("health advertises the new protocol versions and server version", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/health`);
    const j = await res.json();
    assert.equal(j.version, "0.4.2");
    assert.equal(j.protocolVersions[0], "2025-11-25");
  });
});
