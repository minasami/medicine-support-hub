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
 *   - a non-numeric id, or a product with no prerendered document, goes to the app, which
 *     resolves it exactly as before.
 * This Worker is separate from meds-hub-emergency-pages on purpose: it owns only /drug/*, so
 * the emergency and jobs page families cannot be affected by a change here.
 */

const ORIGIN = "https://main.d3lqo1ub8r4z29.amplifyapp.com";
const CACHE_SECONDS = 300;
const MEDICINE_PATH = /^\/drug\/(\d{1,10})\/?$/;

async function fetchPrerendered(id) {
  return fetch(`${ORIGIN}/drug/${id}/index.html`, {
    headers: { accept: "text/html" },
    cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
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
    if (!response.ok) return fetch(request);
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
