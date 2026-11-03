/**
 * Careers hub share / App Link helpers. Pure (no Capacitor imports) so they
 * run under `node --experimental-strip-types --test`.
 */
export const ANDROID_PACKAGE_ID = "com.medicinesupporthub.app";
export const SITE_ORIGIN = "https://medicinesupport.app";
export const CAREERS_PATH = "/careers-ai";
export const CAREERS_CAMPAIGN = { utm_source: "linkedin", utm_campaign: "careers-ai" } as const;
/** Attribution for installs that start from the on-site banner (not LinkedIn). */
export const WEB_BANNER_CAMPAIGN = { utm_source: "web_banner", utm_campaign: "careers-ai" } as const;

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
export function androidIntentLink(path = CAREERS_PATH, campaign: Record<string, string> = WEB_BANNER_CAMPAIGN): string {
  const fallback = encodeURIComponent(playStoreLink(campaign));
  const host = new URL(SITE_ORIGIN).host;
  return `intent://${host}${path}#Intent;scheme=https;package=${ANDROID_PACKAGE_ID};S.browser_fallback_url=${fallback};end`;
}

export type ClientPlatform = "android-app" | "ios-app" | "android-web" | "ios" | "desktop";

/**
 * @param capPlatform Capacitor.getPlatform(): "android" | "ios" | "web".
 * Native platform comes from Capacitor; only the web case sniffs the UA.
 */
export function detectPlatform(userAgent: string, capPlatform: string): ClientPlatform {
  if (capPlatform === "android") return "android-app";
  if (capPlatform === "ios") return "ios-app";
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

/** Allowlisted subpath segment: lowercase slug, e.g. /careers-ai/mercor_medical. */
const CAREERS_SUBPATH = /^\/careers-ai(?:\/[a-z0-9][a-z0-9_-]{0,63}){0,2}$/;

/** Map a careers deep link to an in-app path (keeps query), else null. */
export function mapCareersPath(pathname: string, search = ""): string | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (!CAREERS_SUBPATH.test(path)) return null;
  const q = search && !search.startsWith("?") ? `?${search}` : search;
  return `${path}${q}`;
}

/**
 * Arabic counted noun for "opportunity" after a numeral:
 * 1 فرصة، 2 فرصتين، 3–10 فرص (genitive plural), 11–99 فرصة (singular accusative),
 * 100+ follows the last two digits (n%100 in 3–10 → فرص، else فرصة).
 */
export function arOpportunityNoun(n: number): string {
  const k = Math.abs(Math.trunc(n));
  if (k === 2) return "فرصتين";
  const r = k % 100;
  if (k >= 3 && r >= 3 && r <= 10) return "فرص";
  return "فرصة";
}

/**
 * Arabic "N opportunities" phrase. The dual is a word on its own with no
 * numeral: فرصتان (nominative) / فرصتين (accusative/genitive, e.g. after من).
 */
export function arOpportunityCount(n: number, grammaticalCase: "nom" | "gen" = "gen"): string {
  if (Math.abs(Math.trunc(n)) === 2) return grammaticalCase === "nom" ? "فرصتان" : "فرصتين";
  return `${n} ${arOpportunityNoun(n)}`;
}

/** Arabic total after "من أصل": a bare numeral, except the dual which is a word. */
export function arCountTotal(n: number): string {
  return Math.abs(Math.trunc(n)) === 2 ? "اثنتين" : String(n);
}
