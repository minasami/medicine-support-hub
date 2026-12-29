/**
 * MedS Hub edge router for medicine pages.
 *
 * Why this exists. The site is a single-page app on AWS Amplify. Amplify answers any path it
 * has no file for with the app shell, whose title and canonical belong to the home page. For
 * /drug/<id> the medicine document is prerendered at build time and sits on the origin as
 * /drug/<id>/index.html, but Amplify will not serve it at the clean URL: a custom rule whose
 * target is /<path>/<*>/index.html is rejected ("the wildcard may not be followed by a slash").
 * So the mapping happens one layer up, in Cloudflare, which holds DNS for medshub.tech.
 *
 * Route attached to this Worker (zone medshub.tech):
 *   medshub.tech/drug/<canonical_id>   -> /drug/<canonical_id>/index.html
 *
 * Everything else passes through untouched:
 *   - a request with a query string (?app=1 and friends) goes to the app, so the interactive
 *     page is always reachable from the static document's link;
 *   - a non-numeric id goes to the app, which resolves it exactly as before;
 *   - a product with no prerendered document goes to the app too, which resolves it from the
 *     catalogue - unless that product was published and then withdrawn, which is the one case
 *     answered here (see below).
 * This Worker is separate from meds-hub-emergency-pages on purpose: it owns only /drug/*, so
 * the emergency and jobs page families cannot be affected by a change here.
 *
 * Withdrawn pages. A medicine page leaves the published set when its row stops clearing the
 * quality bar (scripts/medicine-pages/quality-bar.mjs), and the next build simply stops writing
 * its document. That left the URL answering with the app shell and a 200, which a crawler reads
 * as "still here". The ids withdrawn that way are listed in
 * apps/web/public/data/medicine-pages-retired.json, and for those - only those - the absent
 * document is answered 410 Gone with noindex, the way a closed vacancy already is. A row that
 * clears the bar again gets a document at build time and the document wins, because this branch
 * is only reached when there is no document.
 */

const ORIGIN = "https://main.d3lqo1ub8r4z29.amplifyapp.com";
const CACHE_SECONDS = 300;
const MEDICINE_PATH = /^\/drug\/(\d{1,10})\/?$/;
const RETIRED_PATH = "/data/medicine-pages-retired.json";

async function fetchPrerendered(id) {
  return fetch(`${ORIGIN}/drug/${id}/index.html`, {
    headers: { accept: "text/html" },
    cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
  });
}

/** The withdrawn ids, or null when the list could not be read (in which case nothing changes). */
async function retiredIds() {
  try {
    const response = await fetch(`${ORIGIN}${RETIRED_PATH}`, {
      headers: { accept: "application/json" },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    });
    if (!response.ok) return null;
    const body = await response.json();
    if (!Array.isArray(body?.retired)) return null;
    return new Set(body.retired.map((entry) => String(entry.id)));
  } catch {
    return null;
  }
}

const GONE_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>الصفحة دي اتشالت | MedS Hub</title>
<meta name="robots" content="noindex,follow">
<style>body{margin:0;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,Arial,sans-serif;background:#f8fafc;color:#0f172a}main{max-width:42rem;margin:0 auto;padding:48px 20px}a{color:#0f766e}h1{font-size:24px;margin:0 0 12px}p.en{direction:ltr;text-align:left;color:#475569}</style>
</head>
<body><main>
<h1>صفحة الدوا دي مش منشورة</h1>
<p>الصفحة دي كانت منشورة قبل كده واتشالت، لأن مصدرها مش بيثبت التركيز أو العلبة اللي مكتوبة. الدوا نفسه لسه موجود في كتالوج MedS Hub بأسعاره وبياناته.</p>
<p><a href="/medicines">دوّر على الدوا في الكتالوج</a></p>
<p class="en">This medicine page was withdrawn because its cited source does not state the strength and pack it claimed. The product is still in the MedS Hub catalogue.</p>
</main></body></html>`;

function gone(request) {
  return new Response(request.method === "HEAD" ? null : GONE_PAGE, {
    status: 410,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=60",
      "x-msh-worker": "medicine-pages",
      "x-robots-tag": "noindex",
    },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return fetch(request);
    if (url.search) return fetch(request);
    const match = MEDICINE_PATH.exec(url.pathname);
    if (!match) return fetch(request);

    const id = match[1];
    const response = await fetchPrerendered(id);
    if (!response.ok) {
      // No document. A withdrawn page must not read as live; anything else belongs to the app.
      const retired = await retiredIds();
      if (retired?.has(id)) return gone(request);
      return fetch(request);
    }
    return new Response(await response.text(), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": `public, max-age=${CACHE_SECONDS}`,
        "x-msh-worker": "medicine-pages",
      },
    });
  },
};
