/**
 * Per-module backend switches for the AWS Phase 2 API (infra/aws-phase2-api).
 *
 *   VITE_RX_BACKEND            appwrite | aws   prescriptions, items, orders, quotes, order chat
 *   VITE_PROFILES_BACKEND      appwrite | aws   user_profiles (display name) + own user_trust
 *   VITE_CONTRIBUTIONS_BACKEND appwrite | aws   drug_contributions submit + own list
 *   VITE_PHASE2_API_URL        https://<api-id>.execute-api.us-east-1.amazonaws.com
 *
 * Every switch defaults to "appwrite". A module only uses AWS when its switch is exactly "aws" AND
 * VITE_PHASE2_API_URL is an https URL (http://localhost is allowed for local dev). Anything else falls back to
 * Appwrite, so a typo can never half-enable a module. Rolling a module back = unset its switch and rebuild.
 * Auth/sessions, Teams, Storage, push and all Appwrite functions stay on Appwrite regardless of these switches.
 */
export type Backend = "appwrite" | "aws";
export type Phase2Module = "rx" | "profiles" | "contributions";

export const PHASE2_ENV_KEYS: Readonly<Record<Phase2Module, string>> = Object.freeze({
  rx: "VITE_RX_BACKEND",
  profiles: "VITE_PROFILES_BACKEND",
  contributions: "VITE_CONTRIBUTIONS_BACKEND",
});

export type Phase2Config = {
  apiUrl: string | null;
  backends: Record<Phase2Module, Backend>;
};

export function normalizeApiUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().replace(/\/+$/, "");
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const localDev = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !localDev) return null;
  if (url.search || url.hash || url.username || url.password) return null;
  return value;
}

export function resolveBackend(raw: unknown, apiUrl: string | null): Backend {
  return apiUrl && typeof raw === "string" && raw.trim().toLowerCase() === "aws" ? "aws" : "appwrite";
}

export function readPhase2Config(env: Record<string, unknown> | undefined | null): Phase2Config {
  const source = env || {};
  const apiUrl = normalizeApiUrl(source.VITE_PHASE2_API_URL);
  return {
    apiUrl,
    backends: {
      rx: resolveBackend(source[PHASE2_ENV_KEYS.rx], apiUrl),
      profiles: resolveBackend(source[PHASE2_ENV_KEYS.profiles], apiUrl),
      contributions: resolveBackend(source[PHASE2_ENV_KEYS.contributions], apiUrl),
    },
  };
}

const viteEnv =
  typeof import.meta !== "undefined"
    ? ((import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? null)
    : null;

export const PHASE2_CONFIG: Phase2Config = readPhase2Config(viteEnv);

export function backendFor(module: Phase2Module): Backend {
  return PHASE2_CONFIG.backends[module];
}
