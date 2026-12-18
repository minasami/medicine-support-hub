/**
 * The origin every generated SEO artifact advertises.
 *
 * medshub.tech is the primary domain. medicinesupport.app serves the same Amplify deployment on a
 * second custom domain and is meant to redirect here, so a sitemap or canonical URL that names the old
 * host tells search engines the wrong site. The Amplify deploy sets VITE_PUBLIC_SITE_URL; this default
 * keeps local and CI runs that do not set it from emitting the old host.
 */
export const PRIMARY_PUBLIC_ORIGIN = "https://medshub.tech";

/** Normalize a configured origin, or fall back to the primary. Throws on anything that is not a clean https origin. */
export function resolvePublicOrigin(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return PRIMARY_PUBLIC_ORIGIN;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:") {
    throw new Error("VITE_PUBLIC_SITE_URL must use HTTPS.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("VITE_PUBLIC_SITE_URL must be a clean public origin without credentials, query, or hash.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}
