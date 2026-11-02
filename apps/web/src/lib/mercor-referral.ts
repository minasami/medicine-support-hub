/** Built-in public Mercor (Medicine domain) referral link used when no valid env override is set. */
export const DEFAULT_MERCOR_REFERRAL_URL = "https://t.mercor.com/ApSu3";

const ALLOWED_HOSTS = new Set(["t.mercor.com", "work.mercor.com", "mercor.com"]);

/** Returns a safe Mercor referral URL, or null when unset/invalid. */
export function resolveMercorReferralUrl(raw: string | undefined | null): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!ALLOWED_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url.toString();
}

/** Env override if valid, otherwise the built-in default. */
export function getMercorReferralUrl(raw: string | undefined | null): string {
  return resolveMercorReferralUrl(raw) ?? DEFAULT_MERCOR_REFERRAL_URL;
}
