/**
 * Main-thread client for the catalog worker. Every call resolves to `null` when no complete,
 * verified local catalog is available so callers can keep their cloud fallback.
 */
import type { CatalogOp } from "./catalog-engine";
import type { SearchRequest, SearchResponse } from "./catalog-search-core";
import type { MedicineListItem } from "./medicines-appwrite-page";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; message: CatalogOp };
const STATUS_DEADLINE_MS = 500;
const LOOKUP_DEADLINE_MS = 18_000;
let worker: Worker | null | undefined;
let seq = 0;
const pending = new Map<number, Pending>();

function inline(message: CatalogOp): Promise<unknown> {
  return import("./catalog-engine").then(m => m.runCatalogOp(message));
}

function failOver() {
  // The worker could not start or crashed (e.g. a very old WebView): answer in-process instead.
  try { worker?.terminate(); } catch { /* ignore */ }
  worker = null;
  const waiting = [...pending.values()];
  pending.clear();
  for (const p of waiting) inline(p.message).then(p.resolve, p.reject);
}

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    if (typeof Worker === "undefined") throw new Error("No Worker support");
    worker = new Worker(new URL("./catalog-worker.ts", import.meta.url), { type: "module", name: "msh-catalog" });
    worker.onmessage = (event: MessageEvent) => {
      const { id, ok, result, error } = event.data || {};
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (ok) p.resolve(result); else p.reject(new Error(error || "Catalog worker error"));
    };
    worker.onerror = (event) => { event.preventDefault?.(); failOver(); };
  } catch {
    worker = null;
  }
  return worker;
}

function call<T>(message: CatalogOp): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = ++seq;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Verified catalog did not answer in time"));
    }, message.op === "status" ? STATUS_DEADLINE_MS : LOOKUP_DEADLINE_MS);
    const answer = (value: unknown) => { clearTimeout(timeout); resolve(value as T); };
    const fail = (error: Error) => { clearTimeout(timeout); reject(error); };
    const w = getWorker();
    if (!w) { inline(message).then(answer, fail); return; }
    pending.set(id, { resolve: answer, reject: fail, message });
    try { w.postMessage({ id, message }); } catch (error) { pending.delete(id); fail(error as Error); }
  });
}

async function orNull<T>(message: CatalogOp): Promise<T | null> {
  try { return await call<T>(message); } catch { return null; }
}

/** Start loading/verifying the catalog in the worker (no-op if already loaded). */
export function warmLocalCatalog(): void { void orNull({ op: "warm" }); }
/**
 * Warm the snapshot once the page is idle, after the visitor already has live results on screen.
 * That keeps the offline catalog available without the 5.3 MB download competing with the first search,
 * which is what made a cold visitor's live answer lose to the snapshot and its banner.
 */
let idleWarmTimer: number | null = null;
let idleWarmStarted = false;
export function warmLocalCatalogWhenIdle(): void {
  if (idleWarmStarted) return;
  // Debounced: a page can commit a browse page and then the visitor's own search a moment later, so
  // the download waits until live has been quiet for a while and can never race a live request.
  if (idleWarmTimer !== null) window.clearTimeout(idleWarmTimer);
  idleWarmTimer = window.setTimeout(() => {
    idleWarmStarted = true;
    idleWarmTimer = null;
    try { warmLocalCatalog(); } catch { /* the fallback still warms on demand */ }
  }, 5000);
}
/** True only if the verified catalog is already loaded; never waits for a download (starts one if needed). */
export function isLocalCatalogReadyNow(): Promise<boolean> {
  return orNull<{ rows: number }>({ op: "status" }).then(r => Boolean(r && r.rows > 0));
}
export function isLocalCatalogReadyInWorker(): Promise<boolean> {
  return orNull<{ rows: number }>({ op: "warm" }).then(r => Boolean(r && r.rows > 0));
}
export const searchLocalCatalog = (req: SearchRequest) => orNull<SearchResponse>({ op: "search", req });
/** Unlike the others, errors like "Catalog updated" (stale cursor) are rethrown to the caller. */
export async function searchLocalCatalogStrict(req: SearchRequest): Promise<SearchResponse | null> {
  return call<SearchResponse>({ op: "search", req });
}
export const localCatalogItem = (id: number) => orNull<MedicineListItem | null>({ op: "byId", id });
export const localCatalogItemStrict = (id: number) => call<MedicineListItem | null>({ op: "byId", id });
export const localCatalogBarcode = (barcode: string, limit = 10) =>
  orNull<MedicineListItem[]>({ op: "byBarcode", barcode, limit });
export const localCatalogCompany = (slug: string, query: string, limit: number, offset: number) =>
  orNull<{ items: MedicineListItem[]; total: number }>({ op: "company", slug, query, limit, offset });
