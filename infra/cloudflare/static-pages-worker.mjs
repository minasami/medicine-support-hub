/**
 * MedS Hub edge router: the pages Amplify cannot serve at their public URL.
 *
 * Why this exists. The site is a single-page app on AWS Amplify. Amplify answers any path it has no
 * file for with the app shell, which carries the home page's title and canonical. For pages that must
 * be readable without JavaScript — the governorate poison-centre pages and the job listings — that is
 * the wrong document at the right URL, and Google indexes the shell.
 *
 * The files themselves are prerendered correctly at build time and are live on the origin as
 * /emergency/<id>/index.html and /jobs/opening/<slug>/index.html. What Amplify will not do is serve
 * them at the clean URL: a custom rule whose target is /<path>/<*>/index.html is rejected outright
 * ("the wildcard may not be followed by a slash"), and the sibling-file workaround 301s into a loop.
 * So the mapping happens one layer up, in Cloudflare, which already holds the DNS for medshub.tech.
 *
 * Routes attached to this Worker (zone medshub.tech):
 *   medshub.tech/emergency/*      -> the governorate pages
 *   medshub.tech/jobs/opening/*   -> the vacancy pages
 *
 * Anything else on those paths passes through untouched: this Worker never changes a response it did
 * not build. A vacancy that is no longer in the feed has a closed page at its URL (written by
 * scripts/prerender-job-openings.mjs) marked with <meta name="msh-listing-status" content="closed">,
 * and is answered 410 Gone so a crawler drops it instead of re-reading it as an open role.
 *
 * Deploy (Workers Scripts Edit + Workers Routes Write, zone medshub.tech):
 *   curl -X PUT "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/workers/scripts/meds-hub-emergency-pages" \
 *     -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
 *     -F "metadata={\"main_module\":\"worker.mjs\",\"compatibility_date\":\"2026-12-26\"};type=application/json" \
 *     -F "worker.mjs=@infra/cloudflare/static-pages-worker.mjs;type=application/javascript+module"
 *
 * The Worker is named meds-hub-emergency-pages for history; it now serves both page families.
 */

const ORIGIN = "https://main.d3lqo1ub8r4z29.amplifyapp.com";
const CACHE_SECONDS = 300;
const CLOSED_MARKER = 'name="msh-listing-status" content="closed"';

const GOVERNORATES = new Set([
  "cairo", "giza", "qalyubia", "alexandria", "beheira", "matrouh", "gharbia",
  "menoufia", "kafr-el-sheikh", "dakahlia", "damietta", "sharqia", "port-said",
  "ismailia", "suez", "north-sinai", "south-sinai", "fayoum", "beni-suef",
  "minya", "assiut", "sohag", "qena", "luxor", "aswan", "red-sea", "new-valley",
]);

const EMERGENCY_PATH = /^\/emergency\/([a-z][a-z-]*)\/?$/;
const OPENING_PATH = /^\/jobs\/opening\/([^/]+)\/?$/;

/** A path segment from the request, still percent-encoded, or null when it could escape the prefix. */
function safeSegment(raw) {
  if (!raw || raw.length > 240) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!decoded || decoded.length > 200) return null;
  if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("..")) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\-_. ]*$/u.test(decoded)) return null;
  return raw;
}

async function fetchPrerendered(originPath) {
  return fetch(`${ORIGIN}${originPath}`, {
    headers: { accept: "text/html" },
    cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
  });
}

function html(body, status) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": status === 200 ? `public, max-age=${CACHE_SECONDS}` : "public, max-age=60",
      "x-msh-worker": "pages",
    },
  });
}

const MISSING_PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>الصفحة مش موجودة | MedS Hub</title>
<meta name="robots" content="noindex,follow">
<style>body{margin:0;font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Tahoma,Arial,sans-serif;background:#f8fafc;color:#0f172a}main{max-width:42rem;margin:0 auto;padding:48px 20px}a{color:#0f766e}h1{font-size:24px;margin:0 0 12px}</style>
</head>
<body><main>
<h1>الصفحة دي مش موجودة</h1>
<p>الوظيفة دي مش منشورة على ميدس هب، أو اللينك قديم. الوظائف المتاحة كلها على لوحة الوظائف.</p>
<p><a href="/jobs">كل الوظائف على ميدس هب</a></p>
</main></body></html>`;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return fetch(request);

    const emergency = EMERGENCY_PATH.exec(url.pathname);
    if (emergency) {
      const id = emergency[1];
      if (!GOVERNORATES.has(id)) return fetch(request);
      const response = await fetchPrerendered(`/emergency/${id}/index.html`);
      if (!response.ok) return fetch(request);
      return html(await response.text(), 200);
    }

    const opening = OPENING_PATH.exec(url.pathname);
    if (opening) {
      const slug = safeSegment(opening[1]);
      if (!slug) return html(MISSING_PAGE, 404);
      const response = await fetchPrerendered(`/jobs/opening/${slug}/index.html`);
      if (!response.ok) return html(MISSING_PAGE, 404);
      const body = await response.text();
      // A closed vacancy keeps its URL but must not read as open. 410 says so to a crawler.
      if (body.includes(CLOSED_MARKER)) return html(body, 410);
      return html(body, 200);
    }

    return fetch(request);
  },
};
