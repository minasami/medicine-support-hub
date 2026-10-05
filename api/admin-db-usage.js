import {
  appwriteConfig,
  errorStatus,
  requirePlatformAdmin,
  sendJson,
  supabaseConfig,
} from "./_platform-server.js";

function daysValue(request) {
  const raw = Array.isArray(request.query?.days) ? request.query.days[0] : request.query?.days;
  return Math.min(90, Math.max(1, Number(raw) || 30));
}

async function appwriteUsageRequest(params) {
  const { endpoint, project } = appwriteConfig();
  const key = String(process.env.APPWRITE_USAGE_API_KEY || "").trim();
  if (!key) return null;
  const qs = new URLSearchParams();
  for (const metric of params.metrics || []) qs.append("metrics[]", metric);
  for (const dimension of params.dimensions || []) qs.append("dimensions[]", dimension);
  if (params.startAt) qs.set("startAt", params.startAt);
  if (params.endAt) qs.set("endAt", params.endAt);
  if (params.orderBy) qs.set("orderBy", params.orderBy);
  if (params.orderDir) qs.set("orderDir", params.orderDir);
  if (params.limit) qs.set("limit", String(params.limit));
  const response = await fetch(`${endpoint}/usage/events?${qs}`, {
    headers: {
      "X-Appwrite-Project": project,
      "X-Appwrite-Key": key,
      "X-SDK-Name": "msh-admin-usage",
      "X-SDK-Version": "1",
      "X-SDK-Platform": "server",
      "X-SDK-Language": "javascript",
    },
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(data?.message || data?.error || `Appwrite usage HTTP ${response.status}`);
  }
  return data;
}

async function authoritativeAppwriteUsage(since, endAt) {
  if (!String(process.env.APPWRITE_USAGE_API_KEY || "").trim()) {
    return {
      configured: false,
      metric: "databases.operations.reads",
      message: "Set APPWRITE_USAGE_API_KEY with usage.read scope for authoritative reconciliation.",
    };
  }
  try {
    const [totalResponse, sourceResponse] = await Promise.all([
      appwriteUsageRequest({
        metrics: ["databases.operations.reads"],
        startAt: since,
        endAt,
      }),
      appwriteUsageRequest({
        metrics: ["databases.operations.reads"],
        dimensions: ["path", "sdk", "clientType"],
        startAt: since,
        endAt,
        orderBy: "value",
        orderDir: "desc",
        limit: 200,
      }),
    ]);
    const totalPoint = totalResponse?.metrics?.[0]?.points?.[0] || null;
    const sourcePoints = sourceResponse?.metrics?.[0]?.points || [];
    return {
      configured: true,
      metric: "databases.operations.reads",
      total_reads: Number(totalPoint?.value || 0),
      top_sources: sourcePoints.map((point) => ({
        reads: Number(point.value || 0),
        path: point.path || null,
        sdk: point.sdk || null,
        client_type: point.clientType || null,
      })),
    };
  } catch (error) {
    return {
      configured: true,
      metric: "databases.operations.reads",
      error: error instanceof Error ? error.message : String(error),
    };
  }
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

    const endAt = new Date().toISOString();
    const since = new Date(Date.now() - daysValue(request) * 24 * 60 * 60 * 1000).toISOString();
    const [attributionResult, appwrite] = await Promise.all([
      fetch(`${url}/rest/v1/rpc/database_read_usage_summary`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_since: since }),
        signal: AbortSignal.timeout(10000),
      }),
      authoritativeAppwriteUsage(since, endAt),
    ]);
    const text = await attributionResult.text();
    const attribution = text ? JSON.parse(text) : null;
    if (!attributionResult.ok) {
      throw new Error(attribution?.message || attribution?.error || `Usage summary HTTP ${attributionResult.status}`);
    }

    const attributedReads = Number(attribution?.totals?.reads || 0);
    const trustRows = Array.isArray(attribution?.by_trust_level) ? attribution.by_trust_level : [];
    const readsForTrust = (level) =>
      Number(trustRows.find((row) => row?.trust_level === level)?.reads || 0);
    const serverObservedReads = readsForTrust("server");
    const clientReportedReads = readsForTrust("client");
    const authoritativeReads =
      appwrite?.configured && appwrite?.error == null ? Number(appwrite.total_reads || 0) : null;
    const rawGap =
      authoritativeReads == null ? null : authoritativeReads - attributedReads;
    const unattributedReads = rawGap == null ? null : Math.max(0, rawGap);
    const overAttributedReads = rawGap == null ? null : Math.max(0, -rawGap);

    return sendJson(response, 200, {
      since,
      end_at: endAt,
      appwrite,
      attribution: attribution || {},
      reconciliation: {
        authoritative_reads: authoritativeReads,
        attributed_reads: attributedReads,
        server_observed_reads: serverObservedReads,
        client_reported_reads: clientReportedReads,
        unattributed_reads: unattributedReads,
        over_attributed_reads: overAttributedReads,
        attribution_ratio:
          authoritativeReads && authoritativeReads > 0
            ? Number((attributedReads / authoritativeReads).toFixed(4))
            : null,
      },
    }, request);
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
