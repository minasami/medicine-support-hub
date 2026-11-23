/**
 * Canonical public URLs for Medicine Support Hub.
 * Pure (no Capacitor) so node tests and QR generation share one origin.
 *
 * Appwrite Sites serves prerendered {path}/index.html documents at the
 * trailing-slash URL (200). The no-slash form 301-redirects to it. File
 * URLs (sitemap.xml, llms.txt, assets) stay without a trailing slash.
 *
 * Product QR codes use drugDeepLink(): https://medicinesupport.app/drug/:canonicalId/
 * Android App Links already autoVerify pathPrefix /drug and /medicines.
 */
const SITE =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_PUBLIC_SITE_URL) ||
  "https://medicinesupport.app";

const FILE_BASENAMES = new Set([
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "llms-full.txt",
  "apple-app-site-association",
  "assetlinks.json",
  "manifest.webmanifest",
  "manifest.json",
  "favicon.ico",
  "favicon.png",
]);

const FILE_EXTENSIONS = new Set([
  "txt",
  "xml",
  "json",
  "js",
  "mjs",
  "cjs",
  "css",
  "map",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "ico",
  "avif",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "pdf",
  "csv",
  "html",
  "htm",
  "webmanifest",
  "br",
  "gz",
  "mp4",
  "webm",
  "wasm",
]);

export function publicSiteOrigin(): string {
  return String(SITE).replace(/\/$/, "");
}

/** True for file-like public paths that must not get a trailing slash. */
export function isPublicFilePath(pathname: string): boolean {
  const path = String(pathname || "").split("#")[0].split("?")[0];
  const segments = path.split("/").filter(Boolean);
  if (!segments.length) return false;
  const last = segments[segments.length - 1].toLowerCase();
  if (FILE_BASENAMES.has(last)) return true;
  if (segments[0] === ".well-known" && !last.includes(".")) return true;
  const dot = last.lastIndexOf(".");
  if (dot <= 0) return false;
  return FILE_EXTENSIONS.has(last.slice(dot + 1));
}

function partsFor(pathOrUrl: string, origin: string) {
  const raw = String(pathOrUrl || "").trim() || "/";
  const base = `${origin.replace(/\/$/, "")}/`;
  const url = /^https?:\/\//i.test(raw) ? new URL(raw) : new URL(raw.startsWith("/") ? raw : `/${raw}`, base);
  return {
    origin: `${url.protocol}//${url.host}`,
    pathname: url.pathname || "/",
    search: url.search,
    hash: url.hash,
  };
}

/**
 * Path + search + hash, with a trailing slash on document routes only.
 * Root stays "/". File paths never get a trailing slash.
 */
export function canonicalPublicPath(pathOrUrl: string, origin = publicSiteOrigin()): string {
  const { pathname, search, hash } = partsFor(pathOrUrl, origin);
  let path = pathname.replace(/\/{2,}/g, "/") || "/";
  if (path !== "/") {
    if (isPublicFilePath(path)) {
      path = path.replace(/\/+$/, "") || "/";
    } else if (!path.endsWith("/")) {
      path = `${path}/`;
    }
  }
  return `${path}${search}${hash}`;
}

/** Absolute public URL using the trailing-slash rule for document routes. */
export function canonicalPublicUrl(pathOrUrl: string, origin = publicSiteOrigin()): string {
  const raw = String(pathOrUrl || "").trim() || "/";
  const fallbackOrigin = origin.replace(/\/$/, "");
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    const path = canonicalPublicPath(`${url.pathname}${url.search}${url.hash}`, `${url.protocol}//${url.host}`);
    return `${url.protocol}//${url.host}${path}`;
  }
  return `${fallbackOrigin}${canonicalPublicPath(raw, fallbackOrigin)}`;
}

export function drugDeepLink(canonicalId: string | number): string {
  return canonicalPublicUrl(`/drug/${encodeURIComponent(String(canonicalId))}`);
}

export function rxDeepLink(prescriptionId: string): string {
  return canonicalPublicUrl(`/rx/${encodeURIComponent(prescriptionId)}`);
}

export function inviteDeepLink(ref: string): string {
  const q = new URLSearchParams({ ref });
  return canonicalPublicUrl(`/invite?${q.toString()}`);
}
