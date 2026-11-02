/** Returns a safe Mercor referral URL, or null when unset/invalid (card stays hidden). */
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
  const host = url.hostname.toLowerCase();
  if (host !== "work.mercor.com" && host !== "mercor.com") return null;
  return url.toString();
}
