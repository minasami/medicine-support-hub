import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ANALYTICS_CONSENT_KEY,
  googleAnalyticsCookieNames,
  isAnalyticsFreeRoute,
  readAnalyticsChoice,
  saveAnalyticsChoice,
  stripAnalyticsScripts,
} from "./analytics-consent.ts";

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v), data };
}

test("no stored choice means no analytics; only granted or denied are accepted", () => {
  assert.equal(readAnalyticsChoice(memory()), null);
  assert.equal(readAnalyticsChoice(memory({ [ANALYTICS_CONSENT_KEY]: "yes" })), null);
  const store = memory();
  assert.equal(saveAnalyticsChoice("granted", store), true);
  assert.equal(readAnalyticsChoice(store), "granted");
  assert.equal(saveAnalyticsChoice("denied", store), true);
  assert.equal(readAnalyticsChoice(store), "denied");
});

test("blocked storage reports failure instead of throwing", () => {
  const blocked = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } };
  assert.equal(readAnalyticsChoice(blocked), null);
  assert.equal(saveAnalyticsChoice("granted", blocked), false);
});

test("only Google analytics cookies are listed for removal", () => {
  assert.deepEqual(googleAnalyticsCookieNames("a=1; _ga=GA1; _ga_ABC=x; theme=dark; _gid=2; _gcl_au=3"), ["_ga", "_ga_ABC", "_gid", "_gcl_au"]);
});

test("index.html loads GTM only through the consent-gated function", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.match(html, /window\.__mshLoadAnalytics = function/);
  assert.match(html, /getItem\('msh_analytics_consent'\) === 'granted'\) window\.__mshLoadAnalytics\(\)/);
  const gtmUrl = html.indexOf("googletagmanager.com/gtm.js");
  assert.ok(gtmUrl > 0 && gtmUrl < html.indexOf("window.__mshLoadAnalytics = function"), "GTM URL sits inside start(), which only the gate calls");
  assert.equal((html.match(/__mshLoadAnalytics\(\)/g) ?? []).length, 1, "called only from the stored-consent check");
});

test("the emergency routes are analytics-free, and nothing else is", () => {
  for (const path of ["/emergency", "/emergency/", "/emergency/aswan/", "/emergency?x=1", "/poisoning", "/poisoning/"]) {
    assert.equal(isAnalyticsFreeRoute(path), true, path);
  }
  for (const path of ["/", "/medicines", "/emergencyy", "/poison", "/companies/emergency"]) {
    assert.equal(isAnalyticsFreeRoute(path), false, path);
  }
});

test("stripping removes the Google Tag Manager block and keeps the app's own scripts", () => {
  const html = [
    "<html><head>",
    "<script>var appOwned = 1;</script>",
    "<script>(function(){var u='https://www.googletagmanager.com/gtm.js';window.__mshLoadAnalytics=function(){};})();</script>",
    '<script type="module" src="/assets/index-x.js"></script>',
    "</head><body></body></html>",
  ].join("");
  const out = stripAnalyticsScripts(html);
  assert.ok(!out.includes("googletagmanager"), "GTM must not survive");
  assert.ok(!out.includes("__mshLoadAnalytics"), "the consent loader must not survive");
  assert.ok(out.includes("var appOwned = 1"), "an unrelated inline script was removed");
  assert.ok(out.includes('src="/assets/index-x.js"'), "the app bundle was removed");
});

test("index.html refuses to start analytics on the emergency routes", () => {
  const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
  assert.match(html, /analyticsFreePath === '\/emergency'/);
  assert.match(html, /analyticsFreePath === '\/poisoning'/);
  assert.match(html, /if \(!analyticsFree && window\.localStorage\.getItem/);
});
