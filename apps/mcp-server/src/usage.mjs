import { createHash, randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const usageContext = new AsyncLocalStorage();

const SUPABASE_URL = () =>
  String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SERVICE_KEY = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY || "");
const FREE_LIMIT = () =>
  Math.max(0, Number(process.env.MCP_FREE_MONTHLY_REQUEST_LIMIT || 250));
const PRO_LIMIT = () =>
  Math.max(0, Number(process.env.MCP_PRO_MONTHLY_REQUEST_LIMIT || 5000));
const INTERNAL_LIMIT = () =>
  Math.max(0, Number(process.env.MCP_INTERNAL_MONTHLY_REQUEST_LIMIT || 1000000));
const PER_MINUTE_LIMIT = () =>
  Math.max(1, Number(process.env.MCP_ACCOUNT_REQUESTS_PER_MINUTE || 30));
const GLOBAL_DAILY_LIMIT = () =>
  Math.max(1, Number(process.env.MCP_GLOBAL_DAILY_REQUEST_LIMIT || 5000));
const GLOBAL_READ_LIMIT = () =>
  Math.max(1, Number(process.env.MCP_GLOBAL_APPWRITE_READ_LIMIT || 100000));
const APPWRITE_CYCLE_DAY = () =>
  Math.min(28, Math.max(1, Number(process.env.MCP_APPWRITE_CYCLE_DAY || 28)));
const MAX_DB_CALLS_PER_TOOL = () =>
  Math.min(256, Math.max(1, Number(process.env.MCP_MAX_DB_READ_CALLS_PER_TOOL || 64)));
const MAX_RESERVED_READS_PER_TOOL = () =>
  Math.min(10000, Math.max(1, Number(process.env.MCP_MAX_RESERVED_READ_UNITS_PER_TOOL || 1000)));
const PAYWALL_URL = () =>
  process.env.MCP_UPGRADE_URL || "https://medicinesupport.app/account";

export const quotaEnforcementEnabled = () =>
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

export function newMcpRequestId() {
  return randomUUID();
}

export function withMcpUsageContext(
  subjectKey,
  requestId,
  tool,
  fn,
) {
  return usageContext.run(
    {
      subjectKey: subjectKey || "",
      requestId: requestId || "",
      tool: String(tool || "unknown").slice(0, 80),
      readCalls: 0,
      reservedReadUnits: 0,
    },
    fn,
  );
}

export function currentMcpUsageSubject() {
  return usageContext.getStore()?.subjectKey || "";
}

export function currentMcpUsageContext() {
  return usageContext.getStore() || null;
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
  if (!res.ok) {
    throw new Error(
      `usage rpc ${name} HTTP ${res.status}: ${text.slice(0, 240)}`,
    );
  }
  return text ? JSON.parse(text) : null;
}

export class McpUsageGuardError extends Error {
  constructor(reason, data = {}) {
    super(
      reason === "tool_read_budget_exceeded"
        ? "This MCP tool exceeded its database-read safety budget."
        : reason === "platform_read_budget_exceeded"
          ? "Medicine Support Hub MCP database-read budget reached."
          : reason === "rate_limited"
            ? "Medicine Support Hub MCP rate limit reached."
            : reason === "platform_request_budget_exceeded"
              ? "Medicine Support Hub MCP platform request budget reached."
              : "Medicine Support Hub MCP usage control is unavailable.",
    );
    this.code = -32029;
    this.data = { error: reason, ...data };
  }
}

export function isMcpUsageGuardError(error) {
  return error instanceof McpUsageGuardError;
}

function failClosedResult(reason) {
  return {
    allowed: false,
    would_block: true,
    enforcement_enabled: true,
    meteringConfigured: false,
    reason,
    plan_code: "unknown",
    request_count: 0,
    request_limit: null,
    reset_at: null,
  };
}

export async function admitMcpRequestGuard({
  subjectKey,
  requestId,
  tool,
}) {
  const enforcementEnabled = quotaEnforcementEnabled();
  if (!subjectKey || !serviceReady()) {
    return enforcementEnabled
      ? {
          allowed: false,
          would_block: true,
          enforcement_enabled: true,
          configured: false,
          reason: "usage_meter_unavailable",
        }
      : {
          allowed: true,
          would_block: false,
          enforcement_enabled: false,
          configured: false,
        };
  }

  try {
    const data = await rpc("admit_mcp_request_guard", {
      p_subject_key: subjectKey,
      p_request_id: requestId,
      p_tool: String(tool || "unknown").slice(0, 80),
      p_per_minute_limit: PER_MINUTE_LIMIT(),
      p_global_daily_limit: GLOBAL_DAILY_LIMIT(),
      p_enforce: enforcementEnabled,
    });
    const row = Array.isArray(data) ? data[0] : data;
    const withinLimits = row?.within_limits !== false;
    return {
      allowed: enforcementEnabled ? withinLimits : true,
      would_block: !withinLimits,
      enforcement_enabled: enforcementEnabled,
      configured: true,
      reason: row?.reason || null,
      burst_count: Number(row?.burst_count || 0),
      global_count: Number(row?.global_count || 0),
      reset_at: row?.reset_at || null,
    };
  } catch (error) {
    console.warn("[usage] request guard failed", error?.message || error);
    return enforcementEnabled
      ? {
          allowed: false,
          would_block: true,
          enforcement_enabled: true,
          configured: false,
          reason: "usage_meter_unavailable",
        }
      : {
          allowed: true,
          would_block: false,
          enforcement_enabled: false,
          configured: false,
        };
  }
}

export async function consumeMcpQuota(subjectKey) {
  const enforcementEnabled = quotaEnforcementEnabled();
  if (!subjectKey || !serviceReady()) {
    if (enforcementEnabled) return failClosedResult("usage_meter_unavailable");
    return {
      allowed: true,
      would_block: false,
      enforcement_enabled: false,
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
      p_enforce: enforcementEnabled,
    });
    const row = Array.isArray(data) ? data[0] : data;
    const withinQuota = row?.allowed !== false;
    return {
      allowed: enforcementEnabled ? withinQuota : true,
      would_block: !withinQuota,
      enforcement_enabled: enforcementEnabled,
      meteringConfigured: true,
      plan_code: row?.plan_code || "free",
      request_count: Number(row?.request_count || 0),
      request_limit:
        row?.request_limit == null ? null : Number(row.request_limit),
      reset_at: row?.reset_at || null,
    };
  } catch (error) {
    console.warn("[usage] quota check failed", error?.message || error);
    return enforcementEnabled
      ? failClosedResult("usage_meter_unavailable")
      : {
          allowed: true,
          would_block: false,
          enforcement_enabled: false,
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
  const periodStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const resetAt = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const base = SUPABASE_URL();
  const key = SERVICE_KEY();
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
  };

  try {
    const [usageRes, entitlementRes, creditRes] = await Promise.all([
      fetch(
        `${base}/rest/v1/mcp_request_usage_monthly?select=request_count,plan_code&period_start=eq.${periodStart
          .toISOString()
          .slice(0, 10)}&subject_key=eq.${encodeURIComponent(subjectKey)}&limit=1`,
        { headers, signal: AbortSignal.timeout(5000) },
      ),
      fetch(
        `${base}/rest/v1/mcp_entitlements?select=plan_code,status,monthly_request_limit,expires_at,cancel_at_period_end&subject_key=eq.${encodeURIComponent(
          subjectKey,
        )}&limit=1`,
        { headers, signal: AbortSignal.timeout(5000) },
      ),
      fetch(
        `${base}/rest/v1/mcp_paid_credit_packs?select=credits,consumed&subject_key=eq.${encodeURIComponent(
          subjectKey,
        )}&revoked=eq.false`,
        { headers, signal: AbortSignal.timeout(5000) },
      ),
    ]);
    if (!usageRes.ok || !entitlementRes.ok || !creditRes.ok) {
      throw new Error("quota status query failed");
    }

    const usageRows = await usageRes.json();
    const entitlementRows = await entitlementRes.json();
    const creditRows = await creditRes.json();
    const usage = Array.isArray(usageRows) ? usageRows[0] || null : null;
    const entitlement = Array.isArray(entitlementRows)
      ? entitlementRows[0] || null
      : null;
    const entitlementActive =
      entitlement?.status === "active" &&
      (!entitlement.expires_at ||
        Date.parse(entitlement.expires_at) > Date.now());
    const plan = entitlementActive
      ? entitlement.plan_code || "free"
      : "free";
    const configuredLimit =
      entitlementActive && entitlement?.monthly_request_limit != null
        ? Number(entitlement.monthly_request_limit)
        : plan === "internal"
          ? INTERNAL_LIMIT()
          : plan === "pro"
            ? PRO_LIMIT()
            : FREE_LIMIT();
    const used = Number(usage?.request_count || 0);
    const paidCredits = (Array.isArray(creditRows) ? creditRows : []).reduce(
      (sum, row) =>
        sum +
        Math.max(
          0,
          Number(row?.credits || 0) - Number(row?.consumed || 0),
        ),
      0,
    );

    return {
      configured: true,
      enforcement_enabled: quotaEnforcementEnabled(),
      plan,
      requests_used: used,
      requests_limit: configuredLimit,
      requests_remaining: Math.max(0, configuredLimit - used),
      paid_credits: paidCredits,
      would_block: used >= configuredLimit && paidCredits <= 0,
      reset_at: resetAt.toISOString(),
      cancel_at_period_end: Boolean(
        entitlementActive && entitlement?.cancel_at_period_end,
      ),
      entitlement_expires_at: entitlementActive
        ? entitlement?.expires_at || null
        : null,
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
  const reason = quota?.reason || "usage_limit_reached";
  if (reason !== "usage_limit_reached" && reason !== null) {
    return new McpUsageGuardError(reason, {
      reset_at: quota?.reset_at || null,
    });
  }

  const err = new Error(
    "Medicine Support Hub MCP monthly request allowance reached.",
  );
  err.code = -32029;
  err.data = {
    error: "usage_limit_reached",
    plan: quota.plan_code,
    requests_used: quota.request_count,
    requests_limit: quota.request_limit,
    reset_at: quota.reset_at,
    upgrade_url: PAYWALL_URL(),
    upgrade_tool: "buy_mcp_requests",
  };
  return err;
}

function readBoundFromUrl(url) {
  const parsed = new URL(url);
  const list =
    parsed.pathname.endsWith("/documents") ||
    parsed.pathname.endsWith("/rows");
  if (!list) return 1;

  const limits = parsed.searchParams
    .getAll("queries[]")
    .map((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        throw new McpUsageGuardError("invalid_read_bound");
      }
    })
    .filter((query) => query?.method === "limit")
    .map((query) => Number(query?.values?.[0]));

  if (limits.length > 1) {
    throw new McpUsageGuardError("invalid_read_bound");
  }
  const bound = limits.length ? limits[0] : 25;
  if (!Number.isSafeInteger(bound) || bound < 1 || bound > 100) {
    throw new McpUsageGuardError("invalid_read_bound");
  }
  return bound;
}

export async function reserveMcpAppwriteRead(url) {
  const context = usageContext.getStore();
  if (!context) {
    if (quotaEnforcementEnabled()) {
      throw new McpUsageGuardError("unmetered_database_access");
    }
    return {
      allowed: true,
      configured: false,
      reserved_units: 0,
    };
  }

  const bound = readBoundFromUrl(url);
  context.readCalls += 1;
  context.reservedReadUnits += bound;

  if (
    context.readCalls > MAX_DB_CALLS_PER_TOOL() ||
    context.reservedReadUnits > MAX_RESERVED_READS_PER_TOOL()
  ) {
    throw new McpUsageGuardError("tool_read_budget_exceeded", {
      read_calls: context.readCalls,
      reserved_read_units: context.reservedReadUnits,
    });
  }

  const enforcementEnabled = quotaEnforcementEnabled();
  if (!serviceReady()) {
    if (enforcementEnabled) {
      throw new McpUsageGuardError("usage_meter_unavailable");
    }
    return {
      allowed: true,
      configured: false,
      would_block: false,
      reserved_units: bound,
    };
  }

  try {
    const data = await rpc("reserve_mcp_appwrite_read", {
      p_subject_key: context.subjectKey,
      p_request_id: context.requestId,
      p_tool: context.tool,
      p_units: bound,
      p_cycle_day: APPWRITE_CYCLE_DAY(),
      p_global_read_limit: GLOBAL_READ_LIMIT(),
      p_max_calls: MAX_DB_CALLS_PER_TOOL(),
      p_max_tool_units: MAX_RESERVED_READS_PER_TOOL(),
      p_enforce: enforcementEnabled,
    });
    const row = Array.isArray(data) ? data[0] : data;
    const withinBudget = row?.within_budget !== false;
    if (enforcementEnabled && !withinBudget) {
      throw new McpUsageGuardError(
        row?.reason || "platform_read_budget_exceeded",
        {
          reset_at: row?.reset_at || null,
          reserved_read_units: Number(row?.reserved_read_units || 0),
          read_limit: Number(row?.read_limit || GLOBAL_READ_LIMIT()),
        },
      );
    }
    return {
      allowed: true,
      configured: true,
      would_block: !withinBudget,
      reserved_units: bound,
      platform_reserved_units: Number(row?.reserved_read_units || 0),
      read_limit: Number(row?.read_limit || GLOBAL_READ_LIMIT()),
      reset_at: row?.reset_at || null,
    };
  } catch (error) {
    if (isMcpUsageGuardError(error)) throw error;
    console.warn("[usage] read reservation failed", error?.message || error);
    if (enforcementEnabled) {
      throw new McpUsageGuardError("usage_meter_unavailable");
    }
    return {
      allowed: true,
      configured: false,
      would_block: false,
      reserved_units: bound,
    };
  }
}

export async function meteredMcpAppwriteFetch(url, init = {}) {
  const method = String(init.method || "GET").toUpperCase();
  if (method === "GET") {
    await reserveMcpAppwriteRead(url);
  }

  const response = await fetch(url, {
    ...init,
    signal: init.signal || AbortSignal.timeout(15000),
  });

  if (
    method === "GET" &&
    ([401, 403, 429].includes(response.status) || response.status >= 500)
  ) {
    throw new McpUsageGuardError("upstream_unavailable", {
      upstream_status: response.status,
    });
  }
  return response;
}

export async function grantMcpPaidCreditPack({
  provider,
  transactionId,
  orderId,
  subjectKey,
  credits,
  amountMinor,
  currency,
}) {
  const data = await rpc("grant_mcp_paid_credit_pack", {
    p_provider: provider,
    p_transaction_id: transactionId,
    p_order_id: orderId,
    p_subject_key: subjectKey,
    p_credits: credits,
    p_amount_minor: amountMinor,
    p_currency: currency,
  });
  return Array.isArray(data) ? data[0] : data;
}

export async function revokeMcpPaidCreditPack({
  provider,
  orderId,
}) {
  const data = await rpc("revoke_mcp_paid_credit_pack", {
    p_provider: provider,
    p_order_id: orderId,
  });
  return Array.isArray(data) ? data[0] : data;
}


export async function registerMcpBillingPurchase({
  purchaseId,
  provider,
  subjectKey,
  credits,
  amountMinor,
  currency,
}) {
  const data = await rpc("register_mcp_billing_purchase", {
    p_purchase_id: purchaseId,
    p_provider: provider,
    p_subject_key: subjectKey,
    p_credits: credits,
    p_amount_minor: amountMinor,
    p_currency: currency,
  });
  return Array.isArray(data) ? data[0] : data;
}

export async function getMcpBillingPurchase({
  provider,
  purchaseId,
}) {
  const data = await rpc("get_mcp_billing_purchase", {
    p_provider: provider,
    p_purchase_id: purchaseId,
  });
  return Array.isArray(data) ? data[0] : data;
}

export async function updateMcpBillingPurchase({
  provider,
  purchaseId,
  status,
  orderId = null,
  transactionId = null,
}) {
  const data = await rpc("update_mcp_billing_purchase", {
    p_provider: provider,
    p_purchase_id: purchaseId,
    p_status: status,
    p_provider_order_id: orderId,
    p_provider_transaction_id: transactionId,
  });
  return Array.isArray(data) ? data[0] : data;
}

export function appwriteReadUnits(operation, payload) {
  if (operation === "getDocument") return payload ? 1 : 0;
  if (operation === "listDocuments") {
    const docs = payload?.documents;
    return Math.max(1, Array.isArray(docs) ? docs.length : 0);
  }
  if (operation === "getRow") return payload ? 1 : 0;
  if (operation === "listRows") {
    const rows = payload?.rows;
    return Math.max(1, Array.isArray(rows) ? rows.length : 0);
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
  } catch (error) {
    console.warn(
      "[usage] read telemetry failed",
      error?.message || error,
    );
  }
}
