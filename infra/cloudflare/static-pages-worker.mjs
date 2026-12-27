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

/**
 * The two hubs. Their own URLs are not matched by the governorate pattern above, and until now
 * they were served by an Amplify rewrite: when that rule was briefly absent the most important
 * URL in the product answered with the home page's document. The worker now serves them itself,
 * so the hub does not depend on the Amplify rule layer at all.
 */
const HUB_DOCUMENTS = new Map([
  ["/emergency", "/emergency/index.html"],
  ["/emergency/", "/emergency/index.html"],
  ["/poisoning", "/poisoning/index.html"],
  ["/poisoning/", "/poisoning/index.html"],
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

/**
 * Build the response from the origin's own headers, not from scratch.
 *
 * The documents carry a Content-Security-Policy header that the origin sets and a meta tag cannot
 * replace (frame-ancestors is ignored in a meta tag). A response assembled here used to drop it, so
 * the pages this worker served had the weaker of the two policies. Everything except the framing
 * and encoding headers is passed through, and the cache and marker headers are ours.
 */
/**
 * The policy these documents carry. The origin sends it as a header for the hub documents, but not
 * for the governorate documents (their path is not covered by the header rule, and a rule wide
 * enough to cover them also covers the worker's own script, which turns the worker's CSP into
 * connect-src 'none' and stops it storing anything). So when the origin did not send one, the
 * worker derives it from the document it is serving: the hash is computed from the page's own
 * inline script, which means it cannot drift from the script the way a hand-written hash can.
 */
const BASE_POLICY = [
  "default-src 'none'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
];

async function contentSecurityPolicy(body, originResponse) {
  const fromOrigin = originResponse?.headers.get("content-security-policy");
  if (fromOrigin) return fromOrigin;
  const hashes = [];
  const inlineScript = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = inlineScript.exec(body))) {
    const source = match[1];
    if (!source.trim()) continue;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
    const bytes = new Uint8Array(digest);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    hashes.push(`'sha256-${btoa(binary)}'`);
  }
  return ["script-src 'self'", ...hashes, ...BASE_POLICY].join(" ");
}

async function html(body, status, originResponse) {
  const headers = new Headers();
  if (originResponse) {
    for (const [key, value] of originResponse.headers) {
      if (["content-length", "content-encoding", "transfer-encoding", "connection", "age", "cf-cache-status"].includes(key)) continue;
      headers.set(key, value);
    }
  }
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", status === 200 ? `public, max-age=${CACHE_SECONDS}` : "public, max-age=60");
  headers.set("x-msh-worker", "pages");
  headers.set("content-security-policy", await contentSecurityPolicy(body, originResponse));
  return new Response(body, { status, headers });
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

    const hubDocument = HUB_DOCUMENTS.get(url.pathname);
    if (hubDocument) {
      const response = await fetchPrerendered(hubDocument);
      if (!response.ok) return fetch(request);
      return await html(await response.text(), 200, response);
    }

    const emergency = EMERGENCY_PATH.exec(url.pathname);
    if (emergency) {
      const id = emergency[1];
      if (!GOVERNORATES.has(id)) return fetch(request);
      const response = await fetchPrerendered(`/emergency/${id}/index.html`);
      if (!response.ok) return fetch(request);
      return await html(await response.text(), 200, response);
    }

    const opening = OPENING_PATH.exec(url.pathname);
    if (opening) {
      const slug = safeSegment(opening[1]);
      if (!slug) return await html(MISSING_PAGE, 404);
      const response = await fetchPrerendered(`/jobs/opening/${slug}/index.html`);
      if (!response.ok) return await html(MISSING_PAGE, 404);
      const body = await response.text();
      // A closed vacancy keeps its URL but must not read as open. 410 says so to a crawler.
      if (body.includes(CLOSED_MARKER)) return await html(body, 410, response);
      return await html(body, 200, response);
    }

    return fetch(request);
  },
};
