// edge-api ported from functions/edge-api/src/main.js (Appwrite) to Lambda (API Gateway HTTP API, payload v2).
// Same routing and response bodies; /catalog/ping reads the phase 1 RDS catalog instead of Appwrite.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-key,authorization",
  "content-type": "application/json",
};
const json = (status, body) => ({ statusCode: status, headers: CORS, body: JSON.stringify(body) });

export function normalizeQuery(q) {
  return String(q || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u0600-\u06ff\s]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}
const ALIASES = { nortryptalin: "nortriptyline", nortryptyline: "nortriptyline", concor: "concor", panadol: "paracetamol", brufen: "ibuprofen" };
export function expandQuery(q) {
  const n = normalizeQuery(q);
  if (!n) return { primary: "", aliases: [] };
  const aliases = [];
  if (ALIASES[n]) aliases.push(ALIASES[n]);
  const stem = n.replace(/[aeiou]+$/g, "");
  if (stem.length >= 4 && stem !== n) aliases.push(stem);
  return { primary: n, aliases: [...new Set(aliases)].filter((a) => a !== n) };
}
function parseBody(ev) {
  if (!ev.body) return {};
  const raw = ev.isBase64Encoded ? Buffer.from(ev.body, "base64").toString() : ev.body;
  try { const v = JSON.parse(raw); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
// Path inside the edge function: strip the /edge mount prefix used on the shared phase 1 API.
function requestPath(ev, query) {
  if (query.path || query.p) return String(query.path || query.p);
  return (ev.rawPath || "/").replace(/^\/edge/, "") || "/";
}
let countMedicines = null; // injected in tests; lazily bound to RDS in Lambda
async function catalogTotal() {
  if (!countMedicines) {
    const { catalogCount } = await import("./db.mjs");
    countMedicines = catalogCount;
  }
  return countMedicines();
}
export const _setCatalogCounter = (fn) => { countMedicines = fn; };

export async function handler(ev) {
  const method = (ev.requestContext?.http?.method || "GET").toUpperCase();
  if (method === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  const query = ev.queryStringParameters || {};
  const path = requestPath(ev, query).toLowerCase();
  try {
    if (path === "/" || path === "/health" || path.endsWith("/health") || (method === "GET" && !query.action)) {
      if (path.includes("version") || query.action === "version") {
        return json(200, { ok: true, service: "edge-api", region: process.env.AWS_REGION || "us-east-1",
          runtime: process.env.AWS_EXECUTION_ENV || "node", functionId: "edge-api", ts: new Date().toISOString() });
      }
      if (path.includes("catalog/ping") || query.action === "catalog_ping") {
        const total = await catalogTotal();
        return json(200, { ok: true, catalog: "up", sampleTotal: total, ts: new Date().toISOString() });
      }
      if (path.includes("search/expand") || query.action === "expand") {
        const body = parseBody(ev);
        return json(200, { ok: true, ...expandQuery(body.q || body.query || query.q || "") });
      }
      if (path === "/" || path.endsWith("/health") || path === "/health" || method === "GET") {
        return json(200, { ok: true, service: "edge-api", endpoints: ["/health", "/version", "/catalog/ping", "/search/expand"], ts: new Date().toISOString() });
      }
    }
    if (method === "POST") {
      const body = parseBody(ev);
      const action = String(body.action || "expand").toLowerCase();
      if (action === "expand" || path.includes("search/expand")) return json(200, { ok: true, ...expandQuery(body.q || body.query || "") });
      if (action === "health") return json(200, { ok: true, service: "edge-api" });
    }
    return json(404, { ok: false, error: "not_found", path, hint: "Use /health, /version, /catalog/ping, /search/expand" });
  } catch (e) {
    console.error(String(e?.message || e));
    return json(500, { ok: false, error: "internal_error" });
  }
}
