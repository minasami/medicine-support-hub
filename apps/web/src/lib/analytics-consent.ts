/**
 * Analytics consent (privacy policy section 3d). Google Tag Manager is loaded by apps/web/index.html
 * only after the visitor accepts; this file holds the stored choice and the pure helpers.
 */
export const ANALYTICS_CONSENT_KEY = "msh_analytics_consent";
export const ANALYTICS_CHOICES_EVENT = "msh:analytics-choices";
export type AnalyticsChoice = "granted" | "denied";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function readAnalyticsChoice(storage?: StorageLike | null): AnalyticsChoice | null {
  try {
    const value = (storage ?? window.localStorage).getItem(ANALYTICS_CONSENT_KEY);
    return value === "granted" || value === "denied" ? value : null;
  } catch {
    return null;
  }
}

/** Returns false when the choice could not be stored (storage blocked); analytics then stay off. */
export function saveAnalyticsChoice(choice: AnalyticsChoice, storage?: StorageLike | null): boolean {
  try {
    (storage ?? window.localStorage).setItem(ANALYTICS_CONSENT_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

/** Names of the Google analytics cookies we try to remove when a visitor declines after accepting. */
export function isGoogleAnalyticsCookie(name: string): boolean {
  return /^(_ga|_gid|_gat|_gcl_)/.test(name.trim());
}

export function googleAnalyticsCookieNames(cookieHeader: string): string[] {
  return cookieHeader
    .split(";")
    .map((part) => part.split("=")[0].trim())
    .filter((name) => name && isGoogleAnalyticsCookie(name));
}
