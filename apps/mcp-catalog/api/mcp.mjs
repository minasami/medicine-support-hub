import { SERVER, INSTRUCTIONS, TOOLS, callTool } from "../lib/tools.mjs";
import { takeToken, cacheKey, cacheGet, cacheSet, stats, CONFIG } from "../lib/limits.mjs";
import { takeBudget, BUDGET } from "../lib/budget.mjs";
import { PRIVACY_HTML } from "../lib/privacy.mjs";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID");
  res.setHeader("Access-Control-Expose-Headers", "MCP-Session-Id, MCP-Protocol-Version, Retry-After");
  res.setHeader("Cache-Control", "no-store");
}

function rpcError(id, code, message, data) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } };
}

// The endpoint-level ceiling. A caller that hits it gets a plain, honest answer, not a timeout.
function budgetExhausted(id, budget) {
  const scope = budget.scope === "monthly_budget" ? "monthly" : budget.scope === "daily_budget" ? "daily" : "temporary";
  const message =
    budget.scope === "budget_unavailable"
      ? "MedS Hub catalog MCP is temporarily unavailable. Please try again later."
      : `MedS Hub catalog MCP has reached its ${scope} capacity (${budget.used} of ${budget.limit} requests). It is free to use and capped on purpose. Please try again later.`;
  return rpcError(id, -32002, message, {
    scope: budget.scope,
    used: budget.used,
    limit: budget.limit,
    retry_after_seconds: budget.retryAfter,
  });
}

function rateLimited(id, limit) {
  return rpcError(
    id,
    -32001,
    `MedS Hub catalog MCP is rate limited (${limit.scope}). Retry after ${limit.retryAfter} seconds.`,
    { scope: limit.scope, retry_after_seconds: limit.retryAfter },
  );
}

async function handleMessage(message) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
    return rpcError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  try {
    switch (method) {
      case "initialize": {
        const requested = params?.protocolVersion;
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER,
            instructions: INSTRUCTIONS,
          },
        };
      }
      case "notifications/initialized":
      case "notifications/cancelled":
        return null;
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      case "tools/call": {
        const name = params?.name;
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
        const args = params?.arguments || {};

        // Identical repeated queries are served from memory: a popular search does not touch the catalog API again.
        const key = cacheKey(name, args);
        const cached = cacheGet(key);
        if (cached) return { jsonrpc: "2.0", id, result: cached };

        const result = await callTool(name, args);
        if (result && !result.isError) cacheSet(key, result);
        return { jsonrpc: "2.0", id, result };
      }
      case "resources/list":
        return { jsonrpc: "2.0", id, result: { resources: [] } };
      case "prompts/list":
        return { jsonrpc: "2.0", id, result: { prompts: [] } };
      default:
        if (isNotification) return null;
        return rpcError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    const code = err?.code === -32602 ? -32602 : -32603;
    return rpcError(id ?? null, code, err?.message || "Internal error");
  }
}

export default async function handler(req, res) {
  cors(res);

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  // The privacy notice a connector listing points at. Served from the connector itself so the address
  // always describes the code that is running. Not part of the MCP protocol surface.
  const path = String(req.path || "/").replace(/\/+$/, "") || "/";
  if (req.method === "GET" && (path === "/privacy" || path === "/connector-privacy")) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.status(200).send(PRIVACY_HTML);
    return;
  }

  if (req.method === "GET") {
    res.status(200).json({
      ok: true,
      service: SERVER.name,
      title: SERVER.title,
      version: SERVER.version,
      transport: "streamable-http",
      endpoint: "/mcp",
      tools: TOOLS.map((t) => t.name),
      source: "MedS Hub public catalog (read-only)",
      limits: stats(),
      budget: {
        scope: "endpoint-wide, stored in DynamoDB",
        day_cap: BUDGET.dayCap,
        month_cap: BUDGET.monthCap,
      },
    });
    return;
  }

  if (req.method === "DELETE") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  let payload = req.body;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      res.status(400).json(rpcError(null, -32700, "Parse error"));
      return;
    }
  }
  if (!payload) {
    res.status(400).json(rpcError(null, -32700, "Parse error"));
    return;
  }

  const batch = Array.isArray(payload);
  const messages = batch ? payload : [payload];

  // One token per POST, before any work: initialize included, so a client cannot spin up sessions for free.
  const limit = takeToken(req);
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    const body = messages.map((m) => rateLimited(m?.id, limit));
    res.status(429).json(batch ? body : body[0]);
    return;
  }

  // Durable, account-wide ceiling: survives cold starts, scale-out and redeploys.
  const budget = await takeBudget();
  if (!budget.ok) {
    res.setHeader("Retry-After", String(budget.retryAfter));
    const body = messages.map((m) => budgetExhausted(m?.id, budget));
    res.status(503).json(batch ? body : body[0]);
    return;
  }

  const responses = [];
  for (const message of messages) {
    const response = await handleMessage(message);
    if (response) responses.push(response);
  }

  if (messages.some((m) => m?.method === "initialize")) {
    res.setHeader("Mcp-Session-Id", crypto.randomUUID());
  }
  res.setHeader("MCP-Protocol-Version", SUPPORTED_VERSIONS[0]);

  if (!responses.length) {
    res.status(202).end();
    return;
  }

  const accept = String(req.headers.accept || "");
  if (accept.includes("text/event-stream")) {
    res.setHeader("Content-Type", "text/event-stream");
    const body = responses.map((r) => `event: message\ndata: ${JSON.stringify(r)}\n\n`).join("");
    res.status(200).send(body);
    return;
  }
  res.status(200).json(batch ? responses : responses[0]);
}
