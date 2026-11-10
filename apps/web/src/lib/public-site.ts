/**
 * Canonical public URLs for Medicine Support Hub.
 * Pure (no Capacitor) so node tests and QR generation share one origin.
 *
 * Product QR codes use drugDeepLink(): https://medicinesupport.app/drug/:canonicalId
 * Android App Links already autoVerify pathPrefix /drug and /medicines.
 */
const SITE =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_PUBLIC_SITE_URL) ||
  "https://medicinesupport.app";

export function publicSiteOrigin(): string {
  return String(SITE).replace(/\/$/, "");
}

export function drugDeepLink(canonicalId: string | number): string {
  return `${publicSiteOrigin()}/drug/${encodeURIComponent(String(canonicalId))}`;
}

export function rxDeepLink(prescriptionId: string): string {
  return `${publicSiteOrigin()}/rx/${encodeURIComponent(prescriptionId)}`;
}

export function inviteDeepLink(ref: string): string {
  const q = new URLSearchParams({ ref });
  return `${publicSiteOrigin()}/invite?${q.toString()}`;
}
