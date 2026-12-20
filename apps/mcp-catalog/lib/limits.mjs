// Rate limiting and response caching for the MedS Hub catalog MCP.
//
// Scope, stated plainly: state lives in the memory of one serverless instance. It survives between requests
// that land on the same warm instance and is lost when the instance is recycled, so it is a strong speed bump
// for one attacker and a weak cap across a fan-out of instances. A hard, account-wide ceiling needs shared
// state (Redis/KV) or an edge firewall rule; see README.md.

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const CONFIG = {
  /** Requests one client (IP) may make per rolling minute. */
  ipPerMinute: num(process.env.MSH_MCP_IP_PER_MIN, 20),
  /** Requests one client (IP) may make per UTC day. */
  ipPerDay: num(process.env.MSH_MCP_IP_PER_DAY, 300),
  /**
   * Per-instance backstop for total calls per UTC day. The authoritative ceiling is the durable
   * counter in budget.mjs; this one only keeps a single hot instance from doing more than its share,
   * so it is set to the same number rather than below it.
   */
  globalPerDay: num(process.env.MSH_MCP_GLOBAL_PER_DAY, 20000),
  /** How long an identical query result is reused, in ms. */
  cacheTtlMs: num(process.env.MSH_MCP_CACHE_TTL_MS, 300000),
  /** Maximum cached entries per instance. */
  cacheMax: num(process.env.MSH_MCP_CACHE_MAX, 400),
  /** Hard switch: set to "1" to make every tool call fail closed. */
  disabled: process.env.MSH_MCP_DISABLED === "1",
};

function dayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function minuteKey(now = Date.now()) {
  return Math.floor(now / 60000);
}

// One shared state object per instance, kept on globalThis so a module reload does not reset counters.
const state = (globalThis.__mshMcpLimits ||= {
  ips: new Map(), // ip -> { minute: {key,count}, day: {key,count} }
  global: { day: dayKey(), count: 0 },
  cache: new Map(), // key -> { expires, value }
  startedAt: Date.now(),
});

function sweep(now) {
  if (state.ips.size < 5000) return;
  const currentMinute = minuteKey(now);
  const currentDay = dayKey(now);
  for (const [ip, entry] of state.ips) {
    if (entry.day.key !== currentDay || entry.minute.key < currentMinute - 5) state.ips.delete(ip);
  }
}

/**
 * Client identity. x-real-ip is set by Vercel's edge and cannot be forged by the caller; a client-supplied
 * x-forwarded-for can be prepended, so it is only a fallback and then only its last hop is trusted.
 */
export function clientKey(req) {
  const realIp = String(req.headers["x-real-ip"] || "").trim();
  if (realIp) return realIp;
  const vercelForwarded = String(req.headers["x-vercel-forwarded-for"] || "").split(",")[0].trim();
  if (vercelForwarded) return vercelForwarded;
  const hops = String(req.headers["x-forwarded-for"] || "").split(",").map((h) => h.trim()).filter(Boolean);
  return hops.length ? hops[hops.length - 1] : "unknown";
}

/**
 * Take one token for this client and for the endpoint as a whole.
 * Returns { ok: true } or { ok: false, scope, retryAfter }.
 */
export function takeToken(req, now = Date.now()) {
  if (CONFIG.disabled) return { ok: false, scope: "disabled", retryAfter: 3600 };

  const currentDay = dayKey(now);
  if (state.global.day !== currentDay) {
    state.global.day = currentDay;
    state.global.count = 0;
  }
  if (state.global.count >= CONFIG.globalPerDay) {
    return { ok: false, scope: "endpoint_daily_budget", retryAfter: secondsUntilTomorrow(now) };
  }

  const ip = clientKey(req);
  const currentMinute = minuteKey(now);
  let entry = state.ips.get(ip);
  if (!entry) {
    entry = { minute: { key: currentMinute, count: 0 }, day: { key: currentDay, count: 0 } };
    state.ips.set(ip, entry);
  }
  if (entry.minute.key !== currentMinute) {
    entry.minute.key = currentMinute;
    entry.minute.count = 0;
  }
  if (entry.day.key !== currentDay) {
    entry.day.key = currentDay;
    entry.day.count = 0;
  }
  if (entry.minute.count >= CONFIG.ipPerMinute) {
    return { ok: false, scope: "client_per_minute", retryAfter: 60 - (Math.floor(now / 1000) % 60) };
  }
  if (entry.day.count >= CONFIG.ipPerDay) {
    return { ok: false, scope: "client_daily", retryAfter: secondsUntilTomorrow(now) };
  }

  entry.minute.count += 1;
  entry.day.count += 1;
  state.global.count += 1;
  sweep(now);
  return { ok: true };
}

function secondsUntilTomorrow(now) {
  const end = new Date(now);
  end.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((end.getTime() - now) / 1000));
}

export function cacheKey(toolName, args) {
  const normalized = JSON.stringify(args || {}, Object.keys(args || {}).sort());
  return `${toolName}:${normalized}`;
}

export function cacheGet(key, now = Date.now()) {
  const hit = state.cache.get(key);
  if (!hit) return null;
  if (hit.expires <= now) {
    state.cache.delete(key);
    return null;
  }
  // Refresh recency for LRU behaviour.
  state.cache.delete(key);
  state.cache.set(key, hit);
  return hit.value;
}

export function cacheSet(key, value, now = Date.now()) {
  if (state.cache.size >= CONFIG.cacheMax) {
    const oldest = state.cache.keys().next().value;
    if (oldest !== undefined) state.cache.delete(oldest);
  }
  state.cache.set(key, { expires: now + CONFIG.cacheTtlMs, value });
}

export function stats() {
  return {
    instance_started_at: new Date(state.startedAt).toISOString(),
    global: { day: state.global.day, used: state.global.count, limit: CONFIG.globalPerDay },
    clients_tracked: state.ips.size,
    cached_entries: state.cache.size,
    limits: {
      per_ip_per_minute: CONFIG.ipPerMinute,
      per_ip_per_day: CONFIG.ipPerDay,
      cache_ttl_seconds: Math.round(CONFIG.cacheTtlMs / 1000),
      disabled: CONFIG.disabled,
    },
  };
}
