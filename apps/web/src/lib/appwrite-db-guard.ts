/**
 * Appwrite database read guard (installed once, before any Databases client is used).
 *
 * 1. With the local catalog enabled, public catalog collections are never read from Appwrite.
 * 2. Every permitted list/get read is attributed to a low-cardinality surface/feature/collection
 *    usage counter and flushed to the platform telemetry endpoint (stored outside Appwrite).
 * 3. The first "database reads limit exceeded" (HTTP 402) response opens a 30-minute circuit
 *    breaker so clients do not repeatedly spend requests against an exhausted allowance.
 */
import { Databases } from "appwrite";
import { estimateReadUnits, recordClientDbRead } from "./db-read-usage.ts";

const isLocalCatalogEnabled = () => (import.meta as any).env?.VITE_LOCAL_CATALOG_ENABLED !== "false";

export const LOCAL_ONLY_COLLECTIONS = new Set(["medicines", "facets"]);
const PAUSE_KEY = "msh-db-reads-paused-until";
const PAUSE_MS = 30 * 60 * 1000;

export const CLOUD_DATA_UNAVAILABLE_MESSAGE =
  "Account and cloud data are temporarily unavailable. Medicine search and prices still work offline. " +
  "بيانات الحساب والسحابة غير متاحة مؤقتًا. البحث عن الأدوية والأسعار يعمل بدون اتصال.";

export class CloudDataUnavailableError extends Error {
  code = 402;
  type = "msh_cloud_data_unavailable";
  constructor(message = CLOUD_DATA_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = "CloudDataUnavailableError";
  }
}
export class LocalCatalogOnlyError extends Error {
  type = "msh_local_catalog_only";
  constructor(collectionId: string) {
    super(`Public catalog collection "${collectionId}" is served from the on-device catalog.`);
    this.name = "LocalCatalogOnlyError";
  }
}

let pausedUntil = 0;
function readPause(): number {
  try { return Math.max(pausedUntil, Number(globalThis.localStorage?.getItem(PAUSE_KEY) || 0)); }
  catch { return pausedUntil; }
}
export function isCloudDataPaused(now = Date.now()): boolean {
  return readPause() > now;
}
export function isReadLimitError(error: unknown): boolean {
  const e = error as { code?: number; type?: string; message?: string } | null;
  return Boolean(e && (e.type === "limit_databases_reads_exceeded" ||
    (e.code === 402 && /reads? limit/i.test(String(e.message || "")))));
}
function pauseCloudReads() {
  pausedUntil = Date.now() + PAUSE_MS;
  try { globalThis.localStorage?.setItem(PAUSE_KEY, String(pausedUntil)); } catch { /* memory only */ }
  showNotice();
}
function showNotice() {
  if (typeof document === "undefined" || document.getElementById("msh-cloud-notice")) return;
  const bar = document.createElement("div");
  bar.id = "msh-cloud-notice";
  bar.setAttribute("role", "status");
  bar.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483000;background:#0f766e;color:#fff;" +
    "padding:10px 40px 10px 14px;border-radius:10px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25)";
  bar.textContent = CLOUD_DATA_UNAVAILABLE_MESSAGE;
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Dismiss");
  close.textContent = "×";
  close.style.cssText = "position:absolute;top:4px;right:8px;background:none;border:0;color:#fff;font-size:22px;cursor:pointer";
  close.onclick = () => bar.remove();
  bar.appendChild(close);
  const attach = () => document.body?.appendChild(bar);
  if (document.body) attach(); else document.addEventListener("DOMContentLoaded", attach, { once: true });
}

type ReadFn = (this: Databases, databaseId: string, collectionId: string, ...rest: unknown[]) => Promise<unknown>;
let installed = false;
let unguardedList: ReadFn | null = null;

function meter(databaseId: string, collectionId: string, operation: string, payload: unknown, status: "success" | "error") {
  recordClientDbRead({
    databaseId,
    collectionId,
    operation,
    readUnits: status === "success" ? estimateReadUnits(operation, payload) : 0,
    status,
  });
}

/**
 * Narrow, explicit cloud read of a public catalog collection for data the on-device catalog does
 * not carry. Still honours the read-limit circuit breaker and is metered like ordinary reads.
 */
export async function listCatalogDocumentsFromCloud(db: Databases, databaseId: string, collectionId: string,
  queries: string[], options: { fresh?: boolean } = {}): Promise<{ documents: unknown[]; total: number }> {
  if (!options.fresh && isCloudDataPaused()) throw new CloudDataUnavailableError();
  const list = unguardedList || (Databases.prototype as unknown as { listDocuments: ReadFn }).listDocuments;
  try {
    const result = await list.call(db, databaseId, collectionId, queries) as { documents: unknown[]; total: number };
    meter(databaseId, collectionId, "listDocuments", result, "success");
    return result;
  } catch (error) {
    meter(databaseId, collectionId, "listDocuments", null, "error");
    if (isReadLimitError(error)) { pauseCloudReads(); throw new CloudDataUnavailableError(); }
    throw error;
  }
}

export function installAppwriteDbGuard(proto: { listDocuments: ReadFn; getDocument: ReadFn } =
  Databases.prototype as unknown as { listDocuments: ReadFn; getDocument: ReadFn }) {
  if (installed && proto === (Databases.prototype as unknown)) return;
  if (proto === (Databases.prototype as unknown)) installed = true;
  if (proto === (Databases.prototype as unknown)) unguardedList = proto.listDocuments;
  for (const method of ["listDocuments", "getDocument"] as const) {
    const original = proto[method];
    proto[method] = async function guarded(this: Databases, databaseId: string, collectionId: string, ...rest: unknown[]) {
      if (isLocalCatalogEnabled() && LOCAL_ONLY_COLLECTIONS.has(String(collectionId))) {
        throw new LocalCatalogOnlyError(String(collectionId));
      }
      if (isCloudDataPaused()) throw new CloudDataUnavailableError();
      try {
        const result = await original.call(this, databaseId, collectionId, ...rest);
        meter(databaseId, collectionId, method, result, "success");
        return result;
      } catch (error) {
        meter(databaseId, collectionId, method, null, "error");
        if (isReadLimitError(error)) {
          pauseCloudReads();
          throw new CloudDataUnavailableError();
        }
        throw error;
      }
    };
  }
}

export function resetCloudPauseForTesting() {
  pausedUntil = 0;
  try { globalThis.localStorage?.removeItem(PAUSE_KEY); } catch { /* ignore */ }
}
installAppwriteDbGuard();
