import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const usageContext = new AsyncLocalStorage();

export function withMcpUsageContext(subjectKey, fn) {
  return usageContext.run({ subjectKey: subjectKey || "" }, fn);
}

export function currentMcpUsageSubject() {
  return usageContext.getStore()?.subjectKey || "";
}

const SUPABASE_URL = () => String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SERVICE_KEY = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
const FREE_LIMIT = () => Math.max(0, Number(process.env.MCP_FREE_MONTHLY_REQUEST_LIMIT || 250));
const PRO_LIMIT = () => Math.max(0, Number(process.env.MCP_PRO_MONTHLY_REQUEST_LIMIT || 5000));
const INTERNAL_LIMIT = () => Math.max(0, Number(process.env.MCP_INTERNAL_MONTHLY_REQUEST_LIMIT || 1000000));
const PAYWALL_URL = () => process.env.MCP_UPGRADE_URL || "https://medicinesupport.app/account";
const quotaEnforcementEnabled = () =>
  String(process.env.MCP_QUOTA_ENFORCEMENT_ENABLED || "false").toLowerCase() === "true";

function serviceReady() {
  return Boolean(SUPABASE_URL() && SERVICE_KEY());
}

function hash(value) {
  return createHash("sha256").update(String(value || "")).digest("hex");
}

export function quotaSubject({ userId = null, ip = null, clientId = null } = {}) {
  if (userId) return `user:${hash(userId)}`;
  if (clientId) return `client:${hash(clientId)}`;
  if (ip) return `anon:${hash(ip)}`;
  return null;
}

async function rpc(name, body) {
  if (!serviceReady()) return null;
  const res = await fetch(`${SUPABASE_URL()}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY(),
      Authorization: `Bearer ${SERVICE_KEY()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`usage rpc ${name} HTTP ${res.status}: ${text.slice(0, 240)}`);
  return text ? JSON.parse(text) : null;
}

export async function consumeMcpQuota(subjectKey) {
  if (!subjectKey || !serviceReady()) {
    return {
      allowed: true,
      meteringConfigured: false,
      plan_code: "unmetered",
      request_count: 0,
      request_limit: null,
      reset_at: null,
    };
  }

  try {
    const data = await rpc("consume_mcp_request_quota", {
      p_subject_key: subjectKey,
      p_default_plan: "free",
      p_free_limit: FREE_LIMIT(),
      p_pro_limit: PRO_LIMIT(),
      p_internal_limit: INTERNAL_LIMIT(),
      p_enforce: quotaEnforcementEnabled(),
    });
    const row = Array.isArray(data) ? data[0] : data;
    const withinQuota = row?.allowed !== false;
    const enforcementEnabled = quotaEnforcementEnabled();
    return {
      allowed: enforcementEnabled ? withinQuota : true,
      would_block: !withinQuota,
      enforcement_enabled: enforcementEnabled,
      meteringConfigured: true,
      plan_code: row?.plan_code || "free",
      request_count: Number(row?.request_count || 0),
      request_limit: row?.request_limit == null ? null : Number(row.request_limit),
      reset_at: row?.reset_at || null,
    };
  } catch (error) {
    console.warn("[usage] quota check failed; fail-open", error?.message || error);
    return {
      allowed: true,
      meteringConfigured: false,
      plan_code: "unknown",
      request_count: 0,
      request_limit: null,
      reset_at: null,
    };
  }
}

export async function getMcpQuotaStatus(subjectKey) {
  if (!subjectKey || !serviceReady()) {
    return {
      configured: false,
      enforcement_enabled: quotaEnforcementEnabled(),
      plan: "unmetered",
      requests_used: 0,
      requests_limit: null,
      requests_remaining: null,
      reset_at: null,
    };
  }

  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const base = SUPABASE_URL();
  const key = SERVICE_KEY();
  const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };

  try {
    const [usageRes, entitlementRes] = await Promise.all([
      fetch(
        `${base}/rest/v1/mcp_request_usage_monthly?select=request_count,plan_code&period_start=eq.${periodStart.toISOString().slice(0, 10)}&subject_key=eq.${encodeURIComponent(subjectKey)}&limit=1`,
        { headers, signal: AbortSignal.timeout(5000) },
      ),
      fetch(
        `${base}/rest/v1/mcp_entitlements?select=plan_code,status,monthly_request_limit,expires_at,cancel_at_period_end&subject_key=eq.${encodeURIComponent(subjectKey)}&limit=1`,
        { headers, signal: AbortSignal.timeout(5000) },
      ),
    ]);
    if (!usageRes.ok || !entitlementRes.ok) throw new Error("quota status query failed");
    const usageRows = await usageRes.json();
    const entitlementRows = await entitlementRes.json();
    const usage = Array.isArray(usageRows) ? usageRows[0] || null : null;
    const entitlement = Array.isArray(entitlementRows) ? entitlementRows[0] || null : null;
    const entitlementActive =
      entitlement?.status === "active" &&
      (!entitlement.expires_at || Date.parse(entitlement.expires_at) > Date.now());
    const plan = entitlementActive ? entitlement.plan_code || "free" : "free";
    const configuredLimit = entitlementActive && entitlement?.monthly_request_limit != null
      ? Number(entitlement.monthly_request_limit)
      : plan === "internal"
        ? INTERNAL_LIMIT()
        : plan === "pro"
          ? PRO_LIMIT()
          : FREE_LIMIT();
    const used = Number(usage?.request_count || 0);
    return {
      configured: true,
      enforcement_enabled: quotaEnforcementEnabled(),
      plan,
      requests_used: used,
      requests_limit: configuredLimit,
      requests_remaining: Math.max(0, configuredLimit - used),
      would_block: used >= configuredLimit,
      reset_at: resetAt.toISOString(),
      cancel_at_period_end: Boolean(entitlementActive && entitlement?.cancel_at_period_end),
      entitlement_expires_at: entitlementActive ? entitlement?.expires_at || null : null,
    };
  } catch (error) {
    return {
      configured: false,
      enforcement_enabled: quotaEnforcementEnabled(),
      plan: "unknown",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export function quotaExceededError(quota) {
  const err = new Error("Medicine Support Hub MCP monthly request allowance reached.");
  err.code = -32029;
  err.data = {
    error: "usage_limit_reached",
    plan: quota.plan_code,
    requests_used: quota.request_count,
    requests_limit: quota.request_limit,
    reset_at: quota.reset_at,
    upgrade_url: PAYWALL_URL(),
    upgrade_tool: "upgrade_mcp_plan",
    manage_subscription_tool: "manage_mcp_subscription",
  };
  return err;
}

export function appwriteReadUnits(operation, payload) {
  if (operation === "getDocument") return payload ? 1 : 0;
  if (operation === "listDocuments") {
    const docs = payload?.documents;
    return Math.max(1, Array.isArray(docs) ? docs.length : 0);
  }
  return 0;
}

export async function recordMcpDbRead({
  feature = "unknown",
  databaseId = "unknown",
  collectionId = "unknown",
  operation,
  payload = null,
  error = null,
  actorKey = "",
}) {
  if (!operation || !serviceReady()) return;
  const event = {
    timestamp: new Date().toISOString(),
    surface: "mcp",
    feature: String(feature || "unknown").slice(0, 96),
    database_id: String(databaseId || "unknown").slice(0, 96),
    collection_id: String(collectionId || "unknown").slice(0, 128),
    operation: String(operation).slice(0, 64),
    trust_level: "server",
    actor_key: actorKey || currentMcpUsageSubject(),
    request_count: 1,
    read_units: error ? 0 : appwriteReadUnits(operation, payload),
    error_count: error ? 1 : 0,
  };
  try {
    await rpc("ingest_database_read_usage", { p_events: [event] });
  } catch (e) {
    console.warn("[usage] read telemetry failed", e?.message || e);
  }
}
