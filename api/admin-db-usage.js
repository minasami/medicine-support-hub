import { errorStatus, requirePlatformAdmin, sendJson, supabaseConfig } from "./_platform-server.js";

function daysValue(request) {
  const raw = Array.isArray(request.query?.days) ? request.query.days[0] : request.query?.days;
  return Math.min(90, Math.max(1, Number(raw) || 30));
}

export default async function handler(request, response) {
  if (request.method !== "GET" && request.method !== "POST") {
    return sendJson(response, 405, { message: "GET or POST required." }, request);
  }
  try {
    await requirePlatformAdmin(request);
    const { url } = supabaseConfig() || {};
    const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    if (!url || !key) {
      return sendJson(response, 503, { message: "Database usage telemetry is not configured." }, request);
    }

    const since = new Date(Date.now() - daysValue(request) * 24 * 60 * 60 * 1000).toISOString();
    const result = await fetch(`${url}/rest/v1/rpc/database_read_usage_summary`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_since: since }),
      signal: AbortSignal.timeout(10000),
    });
    const text = await result.text();
    const data = text ? JSON.parse(text) : null;
    if (!result.ok) throw new Error(data?.message || data?.error || `Usage summary HTTP ${result.status}`);
    return sendJson(response, 200, data || {}, request);
  } catch (error) {
    console.error("admin-db-usage", error);
    return sendJson(
      response,
      errorStatus(error),
      { message: error instanceof Error ? error.message : "Could not load database usage." },
      request,
    );
  }
}
