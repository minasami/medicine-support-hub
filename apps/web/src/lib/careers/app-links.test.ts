import assert from "node:assert/strict";
import { test } from "node:test";
import { arCountTotal, WEB_BANNER_CAMPAIGN, arOpportunityCount, arOpportunityNoun, androidIntentLink, careersShareLink, detectPlatform, mapCareersPath, playStoreLink, referrerTargetsCareers } from "./app-links.ts";

test("share link is the canonical careers URL with LinkedIn UTM", () => {
  assert.equal(careersShareLink(), "https://medicinesupport.app/careers-ai?utm_source=linkedin&utm_campaign=careers-ai");
});

test("play link carries package id and encoded referrer", () => {
  const u = new URL(playStoreLink());
  assert.equal(u.searchParams.get("id"), "com.medicinesupporthub.app");
  assert.equal(u.searchParams.get("referrer"), "utm_source=linkedin&utm_campaign=careers-ai");
  assert.ok(referrerTargetsCareers(u.searchParams.get("referrer")));
  assert.ok(referrerTargetsCareers(encodeURIComponent("utm_source=linkedin&utm_campaign=careers-ai")));
  assert.ok(!referrerTargetsCareers("utm_source=google-play&utm_medium=organic"));
  assert.ok(!referrerTargetsCareers(null));
});

test("intent link opens app at /careers-ai with Play fallback", () => {
  const l = androidIntentLink();
  assert.ok(l.startsWith("intent://medicinesupport.app/careers-ai#Intent;scheme=https;package=com.medicinesupporthub.app;"));
  const fb = decodeURIComponent(l.match(/S\.browser_fallback_url=([^;]+)/)![1]);
  assert.equal(fb, playStoreLink(WEB_BANNER_CAMPAIGN));
  assert.ok(l.endsWith(";end"));
});

test("platform detection", () => {
  assert.equal(detectPlatform("Mozilla/5.0 (Linux; Android 14)", "android"), "android-app");
  assert.equal(detectPlatform("Mozilla/5.0 (iPhone)", "ios"), "ios-app");
  assert.equal(detectPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)", "web"), "android-web");
  assert.equal(detectPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)", "web"), "ios");
  assert.equal(detectPlatform("Mozilla/5.0 (Windows NT 10.0)", "web"), "desktop");
});

test("careers path mapping keeps query", () => {
  assert.equal(mapCareersPath("/careers-ai/", "?utm_source=linkedin"), "/careers-ai?utm_source=linkedin");
  assert.equal(mapCareersPath("/careers-ai"), "/careers-ai");
  assert.equal(mapCareersPath("/careers-aix"), null);
  assert.equal(mapCareersPath("/careers-ai/mercor_medical", "?utm_source=linkedin"), "/careers-ai/mercor_medical?utm_source=linkedin");
  assert.equal(mapCareersPath("/careers-ai/ai-training/micro1/"), "/careers-ai/ai-training/micro1");
  assert.equal(mapCareersPath("/careers-ai/a/b/c"), null);
  assert.equal(mapCareersPath("/careers-ai/..%2Fadmin"), null);
  assert.equal(mapCareersPath("/careers-ai/Evil<script>"), null);
});

test("Arabic opportunity noun agrees with the count", () => {
  assert.equal(arOpportunityNoun(1), "فرصة");
  assert.equal(arOpportunityNoun(2), "فرصتين");
  for (const n of [3, 7, 10, 103, 110]) assert.equal(arOpportunityNoun(n), "فرص", String(n));
  for (const n of [11, 15, 99, 100, 111, 0]) assert.equal(arOpportunityNoun(n), "فرصة", String(n));
});

test("Arabic dual has no numeral", () => {
  assert.equal(arOpportunityCount(2), "فرصتين");
  assert.equal(arOpportunityCount(2, "nom"), "فرصتان");
  assert.ok(!/2|٢/.test(arOpportunityCount(2)));
  assert.equal(arOpportunityCount(5), "5 فرص");
  assert.equal(arOpportunityCount(12), "12 فرصة");
});

test("banner and intent fallback attribute to web_banner, not linkedin", () => {
  const banner = playStoreLink(WEB_BANNER_CAMPAIGN);
  const ref = new URL(banner).searchParams.get("referrer")!;
  assert.equal(new URLSearchParams(ref).get("utm_source"), "web_banner");
  assert.equal(new URLSearchParams(ref).get("utm_campaign"), "careers-ai");
  const intent = decodeURIComponent(androidIntentLink());
  assert.ok(intent.includes("web_banner") && !intent.includes("linkedin"));
});

test("Arabic shown/total counter has no numeral before a dual", () => {
  const phrase = (shown: number, total: number) => `عرض ${arOpportunityCount(shown)} من أصل ${arCountTotal(total)}`;
  assert.equal(phrase(2, 12), "عرض فرصتين من أصل 12");
  assert.equal(phrase(2, 2), "عرض فرصتين من أصل اثنتين");
  assert.equal(phrase(5, 12), "عرض 5 فرص من أصل 12");
  assert.equal(phrase(11, 12), "عرض 11 فرصة من أصل 12");
  assert.ok(!/(^|\s)[0-9٠-٩]+\s+فرصت/.test(phrase(2, 2)));
});
