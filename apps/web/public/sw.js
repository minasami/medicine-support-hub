/* MedS Hub service worker.
 *
 * Why the emergency directory is precached: medshub.tech/emergency is needed exactly where the
 * network is worst — a village road, a basement, a hospital corridor. The page is useless if it
 * needs a connection to open, so the hub and every governorate page are stored on the device the
 * first time the site is opened, and served from that copy when the network is gone.
 *
 * Two rules the code below keeps:
 *  - a cached page never pretends to be fresh: it is served with the date it was cached, and the
 *    screen shows that date next to the date the numbers were checked;
 *  - a stale page is never served for a governorate that has changed: the cache is named after the
 *    build (stamped at build time from the built assets and the directory), so a deploy installs a
 *    new cache and deletes the old one on activate.
 *
 * The lists below are stamped by scripts/stamp-offline-sw.mjs after `vite build`; the literals here
 * are the development fallbacks (vite serves this file as-is in dev).
 */

/* Capacitor local WebView origins must never keep a service worker.
 * Old https://localhost registrations poison Cache Storage across Play updates
 * (stale shell → blank white screen). Self-destruct + clear caches immediately.
 */
const CAPACITOR_LOCAL_HOSTS = new Set(["localhost", "app.medicinesupport.local"]);
function isCapacitorLocalOrigin() {
  const host = self.location.hostname || "";
  return CAPACITOR_LOCAL_HOSTS.has(host) || /\.local$/i.test(host);
}

if (isCapacitorLocalOrigin()) {
  self.addEventListener("install", (event) => {
    event.waitUntil(self.skipWaiting());
  });
  self.addEventListener("activate", (event) => {
    event.waitUntil(
      (async () => {
        try {
          const keys = await caches.keys();
          await Promise.all(keys.map((key) => caches.delete(key)));
        } catch (_) {}
        try {
          await self.registration.unregister();
        } catch (_) {}
        try {
          const clients = await self.clients.matchAll({ type: "window" });
          await Promise.all(clients.map((client) => client.navigate(client.url)));
        } catch (_) {}
      })(),
    );
  });
  // No fetch handler — never intercept Capacitor asset loads.
} else {

const CACHE_VERSION = "msh-pwa-v4-dev"; // stamped at build: MSH_CACHE_VERSION
const PRECACHE_ASSETS = []; // stamped at build: MSH_PRECACHE_ASSETS
const EMERGENCY_ROUTES = ["/emergency"]; // stamped at build: MSH_EMERGENCY_ROUTES

/** Header put on every cached copy, so a page served from cache can say when it was saved. */
const CACHED_AT_HEADER = "x-msh-cached-at";

/** Small, always-useful shell. The rest of the site is cached as it is visited. */
const APP_SHELL = [
  "/",
  "/offline.html",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/pwa-icon.svg",
  "/pwa-maskable.svg",
];

const PRIVATE_PATH_PREFIXES = [
  "/admin",
  "/workspace",
  "/platform-admin",
  "/admin-users",
  "/dashboard",
  "/employee",
  "/reviewer",
  "/physician",
  "/pharmacist",
  "/pharmacy",
  "/delivery",
  "/branch-manager",
  "/cosmetician",
  "/data-entry",
  "/account",
  "/portal",
  "/login",
  "/track",
  "/ngo",
  "/clinics/emr",
  "/pharmacies/pms",
  "/labs/lms",
  "/radiology/rms",
  "/profiles",
];

function isPrivatePath(pathname) {
  return PRIVATE_PATH_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/** "/emergency/aswan/" and "/emergency/aswan" are the same page to the reader. */
function normalizePath(pathname) {
  const trimmed = (pathname || "/").replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

const EMERGENCY_SET = new Set(EMERGENCY_ROUTES.map(normalizePath));

function isEmergencyPath(pathname) {
  const path = normalizePath(pathname);
  return EMERGENCY_SET.has(path) || path === "/emergency" || path.startsWith("/emergency/");
}

/** Store a response together with the moment it was stored. */
async function putWithTimestamp(cache, request, response) {
  if (!response || !response.ok) return;
  const headers = new Headers(response.headers);
  headers.set(CACHED_AT_HEADER, new Date().toISOString());
  const body = await response.clone().blob();
  await cache.put(
    request,
    new Response(body, { status: response.status, statusText: response.statusText, headers }),
  );
}

async function precache(cache, url) {
  try {
    const request = new Request(url, { cache: "reload", credentials: "same-origin" });
    const response = await fetch(request);
    await putWithTimestamp(cache, url, response);
    return response.ok;
  } catch (_) {
    return false;
  }
}

/**
 * Serve a stored page as the offline copy it is: the same HTML, plus two head tags the app reads
 * to say when this copy was saved. Nothing else about the page changes.
 */
async function serveStoredPage(stored) {
  const cachedAt = stored.headers.get(CACHED_AT_HEADER) || "";
  const html = await stored.text();
  const meta =
    `<meta name="msh-offline-copy" content="1">` +
    `<meta name="msh-offline-cached-at" content="${cachedAt.replace(/[^\dTZ:.\-+]/g, "")}">`;
  const body = /<head[^>]*>/i.test(html)
    ? html.replace(/<head([^>]*)>/i, (match) => `${match}${meta}`)
    : `${meta}${html}`;
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Re-fetch the emergency pages in the background and replace the stored copies. */
async function refreshEmergencyRoutes() {
  const cache = await caches.open(CACHE_VERSION);
  await Promise.all(EMERGENCY_ROUTES.map((route) => precache(cache, route)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      // allSettled, not addAll: one unreachable URL must not cost the visitor the whole cache —
      // and the emergency pages matter more than the rest.
      await Promise.allSettled([
        ...APP_SHELL.map((url) => precache(cache, url)),
        ...PRECACHE_ASSETS.map((url) => precache(cache, url)),
        ...EMERGENCY_ROUTES.map((url) => precache(cache, url)),
      ]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      ),
      self.clients.claim(),
    ]),
  );
});

self.addEventListener("message", (event) => {
  const type = event.data?.type;
  if (type === "SKIP_WAITING") self.skipWaiting();
  // The page sends this when the connection comes back, so the stored emergency pages are
  // refreshed even if the visitor does not open them again.
  if (type === "MSH_REFRESH_EMERGENCY") event.waitUntil(refreshEmergencyRoutes());
});

async function handleEmergencyNavigation(request, url) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    // no-store, so the browser's own HTTP cache cannot answer this with a copy it kept: the only
    // two outcomes are a fresh page from the network, or the copy below with its saved date on it.
    const response = await fetch(request, { cache: "no-store" });
    if (response.ok) {
      await putWithTimestamp(cache, request, response.clone());
    }
    return response;
  } catch (_) {
    const stored =
      (await cache.match(request, { ignoreSearch: true })) ||
      (await cache.match(normalizePath(url.pathname))) ||
      (await cache.match(`${normalizePath(url.pathname)}/`));
    if (stored) return serveStoredPage(stored);
    // Never cached here (a first visit with no signal), or the copy was dropped with an old
    // build. Say so with the number that works without any of this.
    const fallback = await cache.match("/offline.html");
    if (fallback) return fallback;
    return new Response(
      "<!doctype html><meta charset=utf-8><title>MedS Hub — offline</title><p>You are offline and this page has not been saved on this device. Call 123 for an ambulance.</p>",
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js" || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    if (isEmergencyPath(url.pathname)) {
      event.respondWith(handleEmergencyNavigation(request, url));
      return;
    }
    event.respondWith(
      (async () => {
        const privateNavigation = isPrivatePath(url.pathname);
        try {
          const response = await fetch(request);
          if (response.ok && !privateNavigation) {
            const cache = await caches.open(CACHE_VERSION);
            await putWithTimestamp(cache, request, response.clone());
          }
          return response;
        } catch {
          if (!privateNavigation) {
            const cachedRoute = await caches.match(request, { ignoreSearch: true });
            if (cachedRoute) return cachedRoute;
            const appShell = await caches.match("/");
            if (appShell) return appShell;
          }
          return caches.match("/offline.html");
        }
      })(),
    );
    return;
  }

  const destination = request.destination;
  const cacheable =
    ["script", "style", "image", "font", "manifest"].includes(destination) ||
    url.pathname.startsWith("/assets/");
  if (!cacheable) return;

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached && cached.ok) {
        fetch(request).then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(CACHE_VERSION);
            await putWithTimestamp(cache, request, response.clone());
          }
        }).catch(() => {});
        return cached;
      }
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_VERSION);
          await putWithTimestamp(cache, request, response.clone());
        }
        return response;
      } catch {
        return cached || new Response("", { status: 504 });
      }
    })(),
  );
});

}
