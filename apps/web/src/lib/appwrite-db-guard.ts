import { isLiveCatalogQueryEnabled } from "./catalog-live-query-flag.ts";
/**
 * Appwrite database read guard (installed once, before any Databases client is used).
 *
 * 1. With the local catalog enabled, public catalog collections are never read from Appwrite:
 *    search, detail, encyclopedia and company pages use the signed on-device catalog instead.
 * 2. For every other collection (accounts, private records), the first "database reads limit
 *    exceeded" (HTTP 402) response opens a circuit breaker for 30 minutes on this device.
 *    Later reads fail immediately with a clear bilingual error instead of repeated failing
 *    requests, and a small notice explains that account/cloud data is temporarily unavailable.
 * Authentication (Account API) is not a database read and is not affected.
 */
import { Databases } from "appwrite";
import { CATALOG_API_IS_AWS } from "./catalog-endpoint.ts";
// Same rule as isLocalCatalogEnabled() in local-catalog.ts (kept dependency-free so the guard loads first).
const isLocalCatalogEnabled = () => (import.meta as any).env?.VITE_LOCAL_CATALOG_ENABLED !== "false";

// company_profiles is not part of the on-device catalog, so it is read from Appwrite (reads work again on Pro).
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
/**
 * Narrow, explicit cloud read of a public catalog collection for data the on-device catalog does
 * not carry (e.g. company portfolios: most catalog rows have no company link). Still honours the
 * read-limit circuit breaker.
 */
export async function listCatalogDocumentsFromCloud(db: Databases, databaseId: string, collectionId: string,
  queries: string[], options: { fresh?: boolean } = {}): Promise<{ documents: unknown[]; total: number }> {
  // `fresh`: a user-initiated retry sends one real request even while the read-limit breaker is open.
  if (!options.fresh && !CATALOG_API_IS_AWS && isCloudDataPaused()) throw new CloudDataUnavailableError();
  // Browsing never reads the catalogue database while the live query is switched off: an empty answer
  // keeps every caller on its snapshot path instead of making it wait for a connection.
  if (!isLiveCatalogQueryEnabled()) return { documents: [], total: 0 };
  const list = unguardedList || (Databases.prototype as unknown as { listDocuments: ReadFn }).listDocuments;
  try {
    return await list.call(db, databaseId, collectionId, queries) as { documents: unknown[]; total: number };
  } catch (error) {
    if (isReadLimitError(error) && !CATALOG_API_IS_AWS) { pauseCloudReads(); throw new CloudDataUnavailableError(); }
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
      const catalogCollection = LOCAL_ONLY_COLLECTIONS.has(String(collectionId));
      if (isLocalCatalogEnabled() && catalogCollection) {
        throw new LocalCatalogOnlyError(String(collectionId));
      }
      if (isCloudDataPaused() && !(CATALOG_API_IS_AWS && catalogCollection)) throw new CloudDataUnavailableError();
      try {
        return await original.call(this, databaseId, collectionId, ...rest);
      } catch (error) {
        if (isReadLimitError(error) && !(CATALOG_API_IS_AWS && catalogCollection)) {
          pauseCloudReads();
          throw new CloudDataUnavailableError();
        }
        throw error;
      }
    };
  }
}
/** Test helper. */
export function resetCloudPauseForTesting() {
  pausedUntil = 0;
  try { globalThis.localStorage?.removeItem(PAUSE_KEY); } catch { /* ignore */ }
}
installAppwriteDbGuard();
