type UsageStatus = "success" | "error";

export type DbReadUsageEvent = {
  timestamp?: string;
  surface: string;
  feature: string;
  database_id: string;
  collection_id: string;
  operation: string;
  request_count: number;
  read_units: number;
  error_count: number;
};

type RecordArgs = {
  databaseId: string;
  collectionId: string;
  operation: string;
  readUnits?: number;
  status?: UsageStatus;
  feature?: string;
};

const env = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env || {});
const endpoint = env.VITE_DB_USAGE_INGEST_URL || "/api/db-usage";
const configuredSurface = String(env.VITE_DB_USAGE_SURFACE || "").trim().toLowerCase();
const FLUSH_MS = 5000;
const MAX_BATCH = 40;
const pending = new Map<string, DbReadUsageEvent>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function estimateReadUnits(operation: string, payload: unknown): number {
  if (operation === "getDocument") return payload ? 1 : 0;
  if (operation === "listDocuments") {
    const docs = (payload as { documents?: unknown[] } | null)?.documents;
    return Math.max(1, Array.isArray(docs) ? docs.length : 0);
  }
  return 0;
}

export function inferDbUsageSurface(): string {
  if (configuredSurface) return configuredSurface;
  try {
    const capacitor = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (capacitor?.isNativePlatform?.()) return "mobile";
  } catch {
    /* web */
  }
  return "web";
}

export function inferDbUsageFeature(pathname?: string): string {
  const raw =
    pathname ??
    (typeof globalThis.location !== "undefined" ? globalThis.location.pathname : "");
  const first = String(raw || "/")
    .split("?")[0]
    .split("/")
    .filter(Boolean)[0];
  return first ? first.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) : "home";
}

function eventKey(e: DbReadUsageEvent): string {
  return [e.surface, e.feature, e.database_id, e.collection_id, e.operation].join("|");
}

function scheduleFlush() {
  if (flushTimer || typeof window === "undefined") return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushDbReadUsage();
  }, FLUSH_MS);
}

export function recordClientDbRead({
  databaseId,
  collectionId,
  operation,
  readUnits = 0,
  status = "success",
  feature,
}: RecordArgs): void {
  if (!databaseId || !collectionId || !operation) return;
  const event: DbReadUsageEvent = {
    timestamp: new Date().toISOString(),
    surface: inferDbUsageSurface(),
    feature: feature || inferDbUsageFeature(),
    database_id: String(databaseId).slice(0, 96),
    collection_id: String(collectionId).slice(0, 128),
    operation: String(operation).slice(0, 64),
    request_count: 1,
    read_units: Math.max(0, Math.floor(Number(readUnits) || 0)),
    error_count: status === "error" ? 1 : 0,
  };
  const key = eventKey(event);
  const existing = pending.get(key);
  if (existing) {
    existing.request_count += 1;
    existing.read_units += event.read_units;
    existing.error_count += event.error_count;
    existing.timestamp = event.timestamp;
  } else {
    pending.set(key, event);
  }
  if (pending.size >= MAX_BATCH) void flushDbReadUsage();
  else scheduleFlush();
}

export function drainDbReadUsageForTesting(): DbReadUsageEvent[] {
  const out = [...pending.values()];
  pending.clear();
  return out;
}

function takeBatch(): DbReadUsageEvent[] {
  const batch = [...pending.values()].slice(0, MAX_BATCH);
  for (const event of batch) pending.delete(eventKey(event));
  return batch;
}

export async function flushDbReadUsage(useBeacon = false): Promise<void> {
  if (!pending.size || typeof fetch === "undefined") return;
  const events = takeBatch();
  const body = JSON.stringify({ events });
  try {
    if (
      useBeacon &&
      typeof navigator !== "undefined" &&
      typeof navigator.sendBeacon === "function"
    ) {
      const sent = navigator.sendBeacon(endpoint, body);
      if (sent) return;
    }
    await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
      credentials: "omit",
    });
  } catch {
    for (const event of events) {
      const key = eventKey(event);
      const existing = pending.get(key);
      if (existing) {
        existing.request_count += event.request_count;
        existing.read_units += event.read_units;
        existing.error_count += event.error_count;
      } else {
        pending.set(key, event);
      }
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void flushDbReadUsage(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushDbReadUsage(true);
  });
}
