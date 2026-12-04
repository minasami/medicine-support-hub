/**
 * Runtime auth-backend switch for the web app (no rebuild needed to flip).
 *
 * Source of truth: GET <VITE_PHASE2_API_URL>/config -> { authBackend: "appwrite" | "cognito" | "both" },
 * backed by the SSM parameter /meds-hub/auth-backend (infra/aws-phase2-api).
 *
 * Fallback order, so a config outage can never cause a sign-in outage:
 *   1. fresh value from /config
 *   2. the last successfully fetched value, cached in the browser (localStorage)
 *   3. the build default (VITE_AUTH_BACKEND_DEFAULT; "both" during the cutover window, otherwise "appwrite")
 * An invalid value from the network or the cache is ignored.
 */
export type AuthBackend = "appwrite" | "cognito" | "both" | "unavailable";

export const AUTH_BACKEND_CACHE_KEY = "msh.authBackend.v1";
export const STORAGE_CONFIG_CACHE_KEY = "msh.storageConfig.v1";

/** Storage switch served by the same /config response. Every key is optional: a missing one keeps the build-time value. */
export type StorageRuntimeConfig = {
  storageBackend?: "appwrite" | "aws";
  storageBackendOverrides?: string;
  storageApiEndpoint?: string;
};

export function parseStorageRuntimeConfig(input: unknown): StorageRuntimeConfig {
  const out: StorageRuntimeConfig = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  const raw = input as Record<string, unknown>;
  const backend = String(raw.storageBackend ?? "").trim().toLowerCase();
  if (backend === "appwrite" || backend === "aws") out.storageBackend = backend;
  const overrides = raw.storageBackendOverrides;
  if (typeof overrides === "string" && overrides.trim()) out.storageBackendOverrides = overrides.trim();
  const endpoint = String(raw.storageApiEndpoint ?? "").trim().replace(/\/+$/, "");
  if (endpoint.startsWith("https://")) out.storageApiEndpoint = endpoint;
  return out;
}

/** Last storage switch the browser saw, or {} before the first successful fetch. Never throws. */
export function currentStorageConfig(storage?: StorageLike | null): StorageRuntimeConfig {
  try {
    const raw = storage?.getItem(STORAGE_CONFIG_CACHE_KEY);
    return raw ? parseStorageRuntimeConfig(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

export function parseAuthBackend(raw: unknown): AuthBackend | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "appwrite" || v === "cognito" || v === "both") return v;
  return null;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export type RuntimeConfigDeps = {
  apiUrl: string | null;
  buildDefault?: unknown;
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

function readCached(storage: StorageLike | null | undefined): AuthBackend | null {
  try {
    return parseAuthBackend(storage?.getItem(AUTH_BACKEND_CACHE_KEY));
  } catch {
    return null;
  }
}

/** Synchronous best guess for first paint: the cached value, else the build default, else fail closed. Never throws. */
export function currentAuthBackend(deps: Pick<RuntimeConfigDeps, "buildDefault" | "storage" | "apiUrl">): AuthBackend {
  const cached = readCached(deps.storage);
  if (cached) return cached;
  const explicit = parseAuthBackend(deps.buildDefault);
  if (explicit) return explicit;
  // No URL to ask and no explicit default: nothing can name the backend, so do not assume the old one.
  return deps.apiUrl ? "appwrite" : "unavailable";
}

/** Fetch the live value, refresh the cache, and return it. On any failure return currentAuthBackend(). Never throws. */
export async function loadAuthBackend(deps: RuntimeConfigDeps): Promise<AuthBackend> {
  const fallback = currentAuthBackend(deps);
  if (!deps.apiUrl) return fallback;
  const doFetch = deps.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) return fallback;
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), deps.timeoutMs ?? 4000) : null;
  try {
    const res = await doFetch(`${deps.apiUrl}/config`, { method: "GET", cache: "no-store", signal: ctrl?.signal });
    if (!res.ok) return fallback;
    const body = (await res.json()) as { authBackend?: unknown };
    const value = parseAuthBackend(body?.authBackend);
    if (!value) return fallback;
    try {
      deps.storage?.setItem(AUTH_BACKEND_CACHE_KEY, value);
    } catch {
      /* private mode / quota: still use the fetched value */
    }
    return value;
  } catch {
    return fallback;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Which token issuers a client should try, in order. "both" prefers Cognito (the destination) and falls back to Appwrite. */
export function authOrder(backend: AuthBackend): Array<"cognito" | "appwrite"> {
  if (backend === "unavailable") return [];
  return backend === "both" ? ["cognito", "appwrite"] : [backend];
}
