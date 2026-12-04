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
  if (backend === "cognito") return hasCognitoSession ? "cognito" : "none";
  if (backend === "both" && hasCognitoSession) return "cognito";
  return "appwrite";
}

/**
 * Where a sign-in goes. cognito first in cognito and both modes; appwriteFallback says whether an Appwrite sign-in
 * may still be tried after Cognito fails (both mode only, while users may still exist only in Appwrite).
 */
export function signInRoute(backend: AuthBackend): { cognito: boolean; appwriteFallback: boolean } {
  if (backend === "cognito") return { cognito: true, appwriteFallback: false };
  if (backend === "both") return { cognito: true, appwriteFallback: true };
  return { cognito: false, appwriteFallback: true };
}

/** How a password reset works in this mode. `both` keeps the Appwrite link: those accounts still own their hashes. */
export function resetMode(backend: AuthBackend): "link" | "code" {
  return backend === "cognito" ? "code" : "link";
}

export type CodeDelivery = { destination?: string; medium?: string };

/** Cognito reports a code was sent only by returning a delivery destination. No destination: never claim success. */
export function deliverySent(delivery: CodeDelivery | null | undefined): boolean {
  return Boolean(delivery && (delivery.destination || delivery.medium));
}

/** Carried on the error the reset and sign-up screens check, so "we could not send it" is never shown as success. */
export const DELIVERY_UNAVAILABLE = "delivery_unavailable";

export function deliveryUnavailableError(kind: "reset" | "signup"): Error & { code: string } {
  const error = new Error(
    kind === "reset" ? "We could not send the reset code email." : "We could not send the confirmation code email.",
  ) as Error & { code: string };
  error.name = "DeliveryUnavailableError";
  error.code = DELIVERY_UNAVAILABLE;
  return error;
}
