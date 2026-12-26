/* MedS Hub: the emergency pages' own worker.
 *
 * It exists for exactly one case - the number has to be there when the signal is not - and it is
 * deliberately not the app's worker: it caches the emergency documents and nothing else, so it can
 * never pull a bundle, an API call or a third-party request onto these pages.
 *
 * Two rules, the same ones the app's worker keeps:
 *  - the network is asked first, always. The cached copy only answers when the network does not,
 *    so a corrected number reaches the reader on the next visit instead of sitting behind a cache.
 *  - the cache is named, and every other cache this worker ever made is deleted on activate.
 *
 * Bump CACHE_VERSION when the shape of what is stored changes.
 */
const CACHE_PREFIX = "msh-emergency-";
const CACHE_VERSION = "msh-emergency-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.mode !== "navigate") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith("/emergency") && !url.pathname.startsWith("/poisoning")) return;

  event.respondWith(
    (async () => {
      try {
        // no-store: the only two outcomes are a fresh document, or the stored copy below.
        const fresh = await fetch(request, { cache: "no-store" });
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE_VERSION);
          await cache.put(request, fresh.clone());
        }
        return fresh;
      } catch {
        const cache = await caches.open(CACHE_VERSION);
        const stored =
          (await cache.match(request, { ignoreSearch: true })) ||
          (await cache.match(url.pathname)) ||
          (await cache.match(`${url.pathname.replace(/\/+$/, "")}/`));
        if (stored) return stored;
        return new Response(
          "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">" +
            "<title>لا يوجد اتصال</title><body style=\"font-family:system-ui,sans-serif;padding:1.2rem;text-align:right\">" +
            "<h1 style=\"font-size:1.2rem\">لا يوجد اتصال، وهذه الصفحة غير محفوظة على هذا الجهاز</h1>" +
            "<p>اتصل بـ<bdi>123</bdi> للإسعاف — يعمل في كل محافظات مصر.</p></body>",
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
    })(),
  );
});
