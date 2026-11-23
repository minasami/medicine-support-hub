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
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw);
    return {
      origin: `${url.protocol}//${url.host}`,
      pathname: url.pathname || "/",
      search: url.search,
      hash: url.hash,
    };
  }
  const normalized = raw.replace(/^\/+/, "/");
  const url = new URL(normalized.startsWith("/") ? normalized : `/${normalized}`, base);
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
  try {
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
  } catch {
    return "/";
  }
}

function originOf(value: string): string | null {
  try {
    return new URL(value.endsWith("/") ? value : `${value}/`).origin;
  } catch {
    return null;
  }
}

/** Absolute public URL using the trailing-slash rule for same-origin document routes. */
export function canonicalPublicUrl(pathOrUrl: string, origin = publicSiteOrigin()): string {
  const raw = String(pathOrUrl || "").trim() || "/";
  const fallbackOrigin = origin.replace(/\/$/, "");
  if (/^https?:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return `${fallbackOrigin}/`;
    }
    const expected = originOf(fallbackOrigin);
    if (!expected || url.origin !== expected) {
      return url.toString();
    }
    return `${url.origin}${canonicalPublicPath(`${url.pathname}${url.search}${url.hash}`, url.origin)}`;
  }
  return `${fallbackOrigin}${canonicalPublicPath(raw, fallbackOrigin)}`;
}

/** Resolve a logo/image/asset URL without adding a document trailing slash. */
export function absolutePublicAssetUrl(value: string, origin = publicSiteOrigin()): string | null {
  const text = String(value || "").trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) {
    try {
      const url = new URL(text);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      if (!url.hostname) return null;
      return url.toString();
    } catch {
      return null;
    }
  }
  if (!text.startsWith("/") || text.startsWith("//")) return null;
  try {
    return new URL(text, `${origin.replace(/\/$/, "")}/`).toString();
  } catch {
    return null;
  }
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
