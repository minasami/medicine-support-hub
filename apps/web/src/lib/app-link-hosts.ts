/**
 * Which hosts the app treats as its own site (App Links / universal links).
 * Pure (no Capacitor import) so it runs under `node --experimental-strip-types --test`.
 *
 * medshub.tech is the primary domain. medicinesupport.app is still claimed while it serves the
 * same Amplify deployment, so printed QR codes and links in the wild keep opening the app.
 */
const SITE_HOSTS = ["medshub.tech", "medicinesupport.app"] as const;

export function isSiteHost(hostname: string): boolean {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".local")) return true;
  if (host.includes("appwrite")) return true;
  return SITE_HOSTS.some((site) => host === site || host.endsWith(`.${site}`));
}
