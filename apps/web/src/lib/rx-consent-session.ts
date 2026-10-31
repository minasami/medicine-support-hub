/**
 * Single session source for Rx consent record + withdraw.
 *
 * Production (web + Play) always runs with an Appwrite project
 * (VITE_APPWRITE_PROJECT_ID, defaulting to the public production project), and
 * both the Account page (usePatientAuth in lib/patient-auth.tsx) and
 * PrescriptionUpload authenticate against that same Appwrite endpoint/project,
 * so they share the same Appwrite session cookie. lib/auth.tsx is the
 * staff/Supabase login and is NOT used for patients or consent.
 *
 * Fallback: if there is no live Appwrite session (signed out, or a legacy
 * Supabase-only session), consent calls throw `RxConsentNoSessionError` and the
 * UI sends the user to /patient-auth to sign in again instead of silently
 * writing nowhere.
 */
import { account } from "@/lib/appwrite";

export class RxConsentNoSessionError extends Error {
  constructor() {
    super("No signed-in Appwrite session for consent.");
    this.name = "RxConsentNoSessionError";
  }
}

export const rxConsentAccount = account;

/** Resolve the Appwrite account for consent, or throw RxConsentNoSessionError. */
export async function requireRxConsentAccount() {
  try {
    await account.get();
  } catch {
    throw new RxConsentNoSessionError();
  }
  return account;
}
