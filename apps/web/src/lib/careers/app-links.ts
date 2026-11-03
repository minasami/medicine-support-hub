/**
 * Careers hub share / App Link helpers. Pure (no Capacitor imports) so they
 * run under `node --experimental-strip-types --test`.
 */
export const ANDROID_PACKAGE_ID = "com.medicinesupporthub.app";
export const SITE_ORIGIN = "https://medicinesupport.app";
export const CAREERS_PATH = "/careers-ai";
export const CAREERS_CAMPAIGN = { utm_source: "linkedin", utm_campaign: "careers-ai" } as const;

/** The single link to share on LinkedIn. */
export function careersShareLink(origin = SITE_ORIGIN): string {
  const q = new URLSearchParams(CAREERS_CAMPAIGN);
  return `${origin.replace(/\/$/, "")}${CAREERS_PATH}?${q.toString()}`;
}

/** Play listing with an install referrer (readable via the Play Install Referrer API after install). */
export function playStoreLink(campaign: Record<string, string> = CAREERS_CAMPAIGN): string {
  const referrer = new URLSearchParams(campaign).toString();
  const q = new URLSearchParams({ id: ANDROID_PACKAGE_ID, referrer });
  return `https://play.google.com/store/apps/details?${q.toString()}`;
}

/**
 * Chrome-on-Android intent URL: opens the installed app at /careers-ai, or
 * falls back to the Play listing (with referrer) when it is not installed.
 * Needed because a same-site tap inside a browser never triggers App Links.
 */
export function androidIntentLink(path = CAREERS_PATH): string {
  const fallback = encodeURIComponent(playStoreLink());
  const host = new URL(SITE_ORIGIN).host;
  return `intent://${host}${path}#Intent;scheme=https;package=${ANDROID_PACKAGE_ID};S.browser_fallback_url=${fallback};end`;
}

export type ClientPlatform = "android-app" | "android-web" | "ios" | "desktop";

export function detectPlatform(userAgent: string, isNativeApp: boolean): ClientPlatform {
  if (isNativeApp) return "android-app";
  if (/android/i.test(userAgent)) return "android-web";
  if (/iphone|ipad|ipod/i.test(userAgent) || (/macintosh/i.test(userAgent) && /mobile/i.test(userAgent))) return "ios";
  return "desktop";
}

/** True when an install-referrer string came from the careers campaign. */
export function referrerTargetsCareers(referrer: string | null | undefined): boolean {
  if (!referrer) return false;
  try {
    const q = new URLSearchParams(decodeURIComponent(referrer));
    return q.get("utm_campaign") === CAREERS_CAMPAIGN.utm_campaign;
  } catch {
    return false;
  }
}

/** Map a careers deep link (any allowed host) to an in-app path, else null. */
export function mapCareersPath(pathname: string, search = ""): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === CAREERS_PATH) return `${CAREERS_PATH}${search}`;
  return null;
}
