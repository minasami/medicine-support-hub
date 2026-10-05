import { supabaseConfig } from "./_platform-server.js";

const DEFAULT_ORIGINS = new Set([
  "https://medicinesupport.app",
  "https://www.medicinesupport.app",
  "https://medicine-support-hub.vercel.app",
  "https://localhost",
  "http://localhost",
]);

function allowedOrigins() {
  const out = new Set(DEFAULT_ORIGINS);
  for (const value of String(process.env.DB_USAGE_ALLOWED_ORIGINS || "").split(",")) {
    const origin = value.trim();
    if (origin) out.add(origin);
  }
  return out;
}

function parseBody(request) {
  if (request.body && typeof request.body === "object") return request.body;
  if (typeof request.body === "string") return JSON.parse(request.body || "{}");
  return {};
}

function cleanText(value, max) {
  return String(value || "").trim().slice(0, max);
}

export function cleanEvent(raw) {
  const requestedSurface = cleanText(raw?.surface, 48).toLowerCase();
  const surface = requestedSurface === "mobile" ? "mobile" : "web";
  return {
    // Browser telemetry is untrusted. Bucket it by server receipt time so a client
    // cannot backfill/overwrite arbitrary historical periods.
    timestamp: new Date().toISOString(),
    surface,
    feature: cleanText(raw?.feature, 96) || "unknown",
    database_id: cleanText(raw?.database_id, 96) || "unknown",
    collection_id: cleanText(raw?.collection_id, 128) || "unknown",
    operation: cleanText(raw?.operation, 64) || "unknown",
    trust_level: "client",
    actor_key: "",
    request_count: Math.max(0, Math.min(500, Math.floor(Number(raw?.request_count) || 0))),
    read_units: Math.max(0, Math.min(50000, Math.floor(Number(raw?.read_units) || 0))),
    error_count: Math.max(0, Math.min(500, Math.floor(Number(raw?.error_count) || 0))),
  };
}

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.statusCode = 405;
    response.end("POST required");
    return;
  }

  const origin = String(request.headers?.origin || "");
  if (origin && !allowedOrigins().has(origin)) {
    response.statusCode = 403;
    response.end("origin not allowed");
    return;
  }

  let body;
  try {
    body = parseBody(request);
  } catch {
    response.statusCode = 400;
    response.end("invalid json");
    return;
  }

  const rawEvents = Array.isArray(body?.events) ? body.events : [];
  if (!rawEvents.length || rawEvents.length > 50) {
    response.statusCode = 400;
    response.end("events must contain 1-50 items");
    return;
  }

  const { url } = supabaseConfig() || {};
  const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
  if (!url || !serviceRoleKey) {
    response.statusCode = 204;
    response.end();
    return;
  }

  const events = rawEvents.map(cleanEvent);
  try {
    const result = await fetch(`${url}/rest/v1/rpc/ingest_database_read_usage`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_events: events }),
      signal: AbortSignal.timeout(8000),
    });
    if (!result.ok) {
      console.warn("db-usage ingest", result.status, (await result.text()).slice(0, 300));
      response.statusCode = 202;
      response.end();
      return;
    }
    response.statusCode = 204;
    response.end();
  } catch (error) {
    console.warn("db-usage ingest", error);
    response.statusCode = 202;
    response.end();
  }
}
