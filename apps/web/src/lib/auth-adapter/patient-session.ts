/**
 * Which session the patient-facing app is signed in with, decided by the auth adapter's runtime switch.
 *
 * The app keeps its signed-in user in localStorage as a SupabaseSession-shaped mirror. This module owns the two
 * decisions behind that mirror: where a stored session is read from on load, and where a sign-in goes. Pure, so it
 * is unit tested without React, Appwrite or a browser, and it survives deleting the Appwrite SDK later.
 *
 *   appwrite  today's behaviour, unchanged: the Appwrite cookie is the only source
 *   cognito   the Cognito token store only; never an Appwrite call
 *   both      Cognito when the user has a Cognito session, the Appwrite cookie otherwise (cutover window)
 */
import type { AuthBackend } from "../aws-phase2/runtime-config.ts";

/** The mirror shape the UI stores. Same fields as SupabaseSession in patient-auth.tsx. */
export type SessionMirror = {
  access_token: string;
  refresh_token?: string;
  expires_at?: number;
  expires_in?: number;
  user?: { id: string; email?: string };
};

export type SessionUser = { id: string; email?: string };

/** Mirror lifetime, the same 30 days the Appwrite path uses, so a stored session never expires earlier than today's. */
export const MIRROR_TTL_SECONDS = 86400 * 30;

/**
 * The stored mirror for a Cognito identity. It carries no secret: the bearer token is read from the auth adapter on
 * demand, so a copied localStorage entry is not a credential.
 */
export function mirrorFromCognitoUser(who: SessionUser, nowMs: number = Date.now()): SessionMirror {
  return {
    access_token: `cognito_${who.id}`,
    user: { id: who.id, email: who.email ?? "" },
    expires_at: Math.floor(nowMs / 1000) + MIRROR_TTL_SECONDS,
  };
}

/** Where a stored session is read from on load. "none" means signed out without touching Appwrite. */
export function sessionSource(
  backend: AuthBackend,
  hasCognitoSession: boolean,
): "cognito" | "appwrite" | "none" {
  if (backend === "unavailable") return "none";
  if (backend === "cognito") return hasCognitoSession ? "cognito" : "none";
  if (backend === "both" && hasCognitoSession) return "cognito";
  return "appwrite";
}

/**
 * Where a sign-in goes. cognito first in cognito and both modes; appwriteFallback says whether an Appwrite sign-in
 * may still be tried after Cognito fails (both mode only, while users may still exist only in Appwrite).
 */
export function signInRoute(backend: AuthBackend): { cognito: boolean; appwriteFallback: boolean } {
  if (backend === "unavailable") return { cognito: false, appwriteFallback: false };
  if (backend === "cognito") return { cognito: true, appwriteFallback: false };
  if (backend === "both") return { cognito: true, appwriteFallback: true };
  return { cognito: false, appwriteFallback: true };
}

/** How a password reset works in this mode. `both` keeps the Appwrite link: those accounts still own their hashes. */
export function resetMode(backend: AuthBackend): "link" | "code" {
  // "unavailable" must not offer an Appwrite link: there is no reachable backend to send it to.
  return backend === "cognito" || backend === "unavailable" ? "code" : "link";
}

export type CodeDelivery = { destination?: string; medium?: string };

/** Cognito reports a code was sent only by returning a delivery destination. No destination: never claim success. */
export function deliverySent(delivery: CodeDelivery | null | undefined): boolean {
  return Boolean(delivery && (delivery.destination || delivery.medium));
}

/** Carried on the error the reset and sign-up screens check, so "we could not send it" is never shown as success. */
export const DELIVERY_UNAVAILABLE = "delivery_unavailable";

export const AUTH_UNAVAILABLE = "AUTH_UNAVAILABLE";

/**
 * Raised when the auth backend refused the request and no session exists. Callers must show this, never a success
 * screen: a fabricated session is the one lie that makes a visitor believe they have an account.
 */
export function authUnavailableError(): Error & { code: string } {
  const error = new Error("Sign-in is temporarily unavailable. Nothing was changed.") as Error & { code: string };
  error.name = "AuthUnavailableError";
  error.code = AUTH_UNAVAILABLE;
  return error;
}

export function deliveryUnavailableError(kind: "reset" | "signup"): Error & { code: string } {
  const error = new Error(
    kind === "reset" ? "We could not send the reset code email." : "We could not send the confirmation code email.",
  ) as Error & { code: string };
  error.name = "DeliveryUnavailableError";
  error.code = DELIVERY_UNAVAILABLE;
  return error;
}

/** The one path the hosted UI may return to. Fixed here so a redirect cannot be pointed somewhere else. */
export function callbackRedirectUri(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/auth/callback`;
}

/**
 * The redirect_uri a hosted-UI sign-in uses, and must repeat when the code comes back. On native the sign-in
 * leaves the WebView for a Custom Tab and returns through the app scheme; on the web it returns to this
 * origin's callback path. Cognito refuses the exchange unless the token request sends the same value the
 * authorize request did, so both halves call this one function rather than each deciding for itself.
 */
export function hostedRedirectUri(origin: string, native: boolean, nativeRedirectUri: string): string {
  return native ? nativeRedirectUri : callbackRedirectUri(origin);
}

/** What the hosted UI put on the callback URL: a code, an error, or neither. Never trusted beyond this. */
export function parseCallbackParams(search: string): { code?: string; error?: string; state?: string } {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const pick = (key: string) => params.get(key)?.trim() || undefined;
  return { code: pick("code"), error: pick("error"), state: pick("state") };
}

/** The state has to match the value stored before the redirect; a missing or different one is refused. */
export function stateMatches(expected: string | null | undefined, received: string | undefined): boolean {
  return Boolean(expected && received && expected === received);
}

/** A fresh state value for the hosted-UI redirect. */
export function newOAuthState(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** Where the pre-redirect state value is kept for the round trip. */
export const OAUTH_STATE_KEY = "msh.hostedOAuthState.v1";

type StateStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;

export function saveOAuthState(storage: StateStorage, state: string): void {
  try {
    storage?.setItem(OAUTH_STATE_KEY, state);
  } catch {
    /* storage unavailable: the callback then refuses the sign-in instead of guessing */
  }
}

export function readOAuthState(storage: StateStorage): string | null {
  try {
    return storage?.getItem(OAUTH_STATE_KEY) ?? null;
  } catch {
    return null;
  }
}

export function clearOAuthState(storage: StateStorage): void {
  try {
    storage?.removeItem(OAUTH_STATE_KEY);
  } catch {
    /* nothing to clear */
  }
}

/** Cognito has no client-side path for some Appwrite calls yet. Those must say so, never fall through. */
export const COGNITO_NOT_AVAILABLE = "cognito_not_available";

export function cognitoUnavailableError(what: string): Error & { code: string } {
  const error = new Error(`${what} is not available yet while the app runs on Cognito.`) as Error & { code: string };
  error.name = "CognitoUnavailableError";
  error.code = COGNITO_NOT_AVAILABLE;
  return error;
}
