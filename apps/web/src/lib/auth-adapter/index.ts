/**
 * App-wide auth session wiring (the only auth-adapter file that imports Appwrite, so it is the one to delete when
 * Appwrite goes away). Build-time inputs, all optional:
 *   VITE_AUTH_BACKEND_DEFAULT  appwrite | cognito | both   used only on a first-ever load with no cached runtime value
 *   VITE_COGNITO_CLIENT_ID     Cognito web app client id
 *   VITE_COGNITO_REGION        default us-east-1
 * With none of them set the behaviour is exactly today's: the Appwrite JWT.
 */
import { account } from "@/lib/appwrite";
import { PHASE2_CONFIG } from "../aws-phase2/backends";
import { currentAuthBackend, loadAuthBackend, type AuthBackend } from "../aws-phase2/runtime-config";
import { createAuthSession } from "./session";

const env = (import.meta as unknown as { env?: Record<string, unknown> }).env ?? {};
const storage = typeof localStorage !== "undefined" ? localStorage : null;
const buildDefault = env.VITE_AUTH_BACKEND_DEFAULT;
const clientId = typeof env.VITE_COGNITO_CLIENT_ID === "string" ? env.VITE_COGNITO_CLIENT_ID.trim() : "";
const region = typeof env.VITE_COGNITO_REGION === "string" && env.VITE_COGNITO_REGION.trim() ? env.VITE_COGNITO_REGION.trim() : "us-east-1";
/** Hosted UI base URL, needed only for federated (Google) sign-in: https://<DomainPrefix>.auth.<region>.amazoncognito.com */
const hostedDomain = typeof env.VITE_COGNITO_DOMAIN === "string" ? env.VITE_COGNITO_DOMAIN.trim() : "";

let backend: AuthBackend = currentAuthBackend({ buildDefault, storage, apiUrl: PHASE2_CONFIG.apiUrl });

/** Refresh the runtime switch from GET /config (fails safe to the cached value). Call once at startup. */
export async function refreshAuthBackend(): Promise<AuthBackend> {
  backend = await loadAuthBackend({ apiUrl: PHASE2_CONFIG.apiUrl, buildDefault, storage });
  return backend;
}

export const authBackend = (): AuthBackend => backend;

export const authSession = createAuthSession({
  backend: authBackend,
  storage,
  cognito: clientId ? { region, clientId, domain: hostedDomain || undefined } : null,
  appwriteJwt: async () => (await account.createJWT()).jwt,
});

if (typeof window !== "undefined" && PHASE2_CONFIG.apiUrl) void refreshAuthBackend();
