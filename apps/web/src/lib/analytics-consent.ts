/**
 * Analytics consent (privacy policy section 3d). Google Tag Manager is loaded by apps/web/index.html
 * only after the visitor accepts; this file holds the stored choice and the pure helpers.
 */
export const ANALYTICS_CONSENT_KEY = "msh_analytics_consent";
export const ANALYTICS_CHOICES_EVENT = "msh:analytics-choices";
export type AnalyticsChoice = "granted" | "denied";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/**
 * Routes that make no third-party request and ask the reader nothing.
 *
 * The emergency screen is a list of numbers to dial. A consent bar sits over them, and a Google tag
 * on that page is a request to a third party in exactly the moment the page exists for. So those
 * routes carry no analytics script at all: the prerendered document has the snippet stripped, the
 * page-level gate in index.html will not start GTM there even for a visitor who accepted elsewhere,
 * and the consent bar itself is not rendered. Matched by path prefix, so `/emergency/*` and the
 * `/poisoning` alias are covered.
 */
export const ANALYTICS_FREE_ROUTES = ["/emergency", "/poisoning"];

/** True when nothing analytics-related may load or be asked on this path. */
export function isAnalyticsFreeRoute(path: string): boolean {
  const withoutQuery = (path || "/").split(/[?#]/)[0].trim().toLowerCase();
  const normalized = withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, "") : withoutQuery;
  return ANALYTICS_FREE_ROUTES.some(
    (route) => normalized === route || normalized.startsWith(`${route}/`),
  );
}

/**
 * Remove every script block that mentions Google Tag Manager or the consent loader.
 *
 * Used when the emergency pages are prerendered: their document must not carry the snippet at all,
 * not merely not call it. Kept here, next to the routes it serves, so the rule has one home.
 */
export function stripAnalyticsScripts(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (block) =>
    /googletagmanager|GTM-WLV5JX7C|__mshLoadAnalytics/.test(block) ? "" : block,
  );
}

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
