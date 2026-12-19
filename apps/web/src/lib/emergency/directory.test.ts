/**
 * Invariants for the emergency directory.
 *
 * The screen's whole claim is "every number comes from the organisation's own page, and every
 * link was checked". These tests are what keeps that true as entries are added.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/directory.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EMERGENCY_DISCLAIMER, PAGE_COPY } from "./content.ts";
import {
  DIRECTORY,
  DIRECTORY_CHECKED_ON,
  EGYPT_REFERENCES,
  HOTLINES,
  INTERNATIONAL_REFERENCES,
  hostOf,
  telHref,
} from "./directory.ts";

const ALL_STRINGS = DIRECTORY.flatMap((e) => [
  e.orgAr,
  e.orgEn,
  e.titleAr,
  e.titleEn,
  e.whyAr,
  e.whyEn,
  e.noteAr || "",
  e.noteEn || "",
]).concat([EMERGENCY_DISCLAIMER.ar, EMERGENCY_DISCLAIMER.en, ...Object.values(PAGE_COPY)]);

test("every entry points at an https page and carries the date it was checked", () => {
  for (const e of DIRECTORY) {
    // HTTPS everywhere, except an organisation whose own site does not serve it at all; those entries
    // must say so, and the screen shows the reader that the page is not encrypted.
    const scheme = e.tlsUnavailable ? /^http:\/\// : /^https:\/\//;
    assert.match(e.url, scheme, `${e.id} url`);
    if (e.tlsUnavailable) assert.equal(e.url.startsWith("http://"), true, `${e.id} tlsUnavailable must be a plain-http entry`);
    assert.match(e.verifiedOn, /^\d{4}-\d{2}-\d{2}$/, `${e.id} verifiedOn`);
    assert.equal(e.verifiedOn, DIRECTORY_CHECKED_ON, `${e.id} verifiedOn must be the date it was read`);
    assert.ok(e.orgAr.trim() && e.orgEn.trim(), `${e.id} needs the organisation in both languages`);
    assert.ok(e.titleAr.trim() && e.titleEn.trim(), `${e.id} needs a title in both languages`);
    assert.ok(e.whyAr.trim().length > 20 && e.whyEn.trim().length > 20, `${e.id} needs a real reason to be here`);
    assert.ok(e.lang === "ar" || e.lang === "en", `${e.id} lang`);
    assert.ok(hostOf(e.url).includes("."), `${e.id} url host`);
  }
});

test("ids are unique", () => {
  const ids = DIRECTORY.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("every hotline number comes from a page of the same organisation, with its evidence URL", () => {
  assert.ok(HOTLINES.length >= 3, "the screen needs at least the ambulance and the poison centres");
  for (const h of HOTLINES) {
    assert.ok(h.dial, `${h.id} dial`);
    assert.match(h.dial!, /^\d{3,15}$/, `${h.id} dial must be digits only`);
    assert.equal(telHref(h.dial!), `tel:${h.dial}`);
    assert.ok(h.display && /\d/.test(h.display), `${h.id} display`);
    assert.ok(h.evidenceUrl, `${h.id} must name the page the number was read on`);
    assert.match(h.evidenceUrl!, h.tlsUnavailable ? /^http:\/\// : /^https:\/\//, `${h.id} evidenceUrl`);
    assert.equal(hostOf(h.evidenceUrl!), hostOf(h.url), `${h.id} evidence must be the organisation's own site`);
  }
});

test("123 is present and is the first thing on the screen", () => {
  assert.equal(HOTLINES[0].dial, "123");
  assert.match(HOTLINES[0].orgEn, /Ambulance/i);
});

test("no clinical claims of ours: no dose, no diagnosis, no 'safe'", () => {
  const banned = [
    /\bsafe\b/i, /\bharmless\b/i, /\bno risk\b/i, /آمن/, /أمان/, /غير ضار/, /بدون خطر/, /لا خطر/,
    /mg\s*\/\s*kg/i, /ملجم\s*\/\s*كجم/, /\b\d+\s*(mg|mcg|ml|g)\b/i, /\d+\s*(قرص|أقراص|كبسولة|ملعقة)\b/,
    /تشخيص/, /\bdiagnos/i, /أنت مصاب/, /هذا (?:تسمم|تشنج|نزيف)/,
  ];
  for (const text of ALL_STRINGS) {
    for (const pattern of banned) {
      assert.ok(!pattern.test(text), `banned wording ${pattern} in: ${text}`);
    }
  }
});

test("the disclaimer names 123 and says it is not advice about your case", () => {
  assert.ok(/123/.test(EMERGENCY_DISCLAIMER.ar) && /123/.test(EMERGENCY_DISCLAIMER.en));
  assert.ok(/ليست نصيحة طبية/.test(EMERGENCY_DISCLAIMER.ar));
  assert.ok(/not medical advice about your case/.test(EMERGENCY_DISCLAIMER.en));
});

test("the 15151 number that circulates as a poison line never appears", () => {
  assert.ok(!/15151/.test(JSON.stringify(DIRECTORY)));
});

test("the directory covers Egypt and international bodies, with Arabic material for pharmacists", () => {
  assert.ok(EGYPT_REFERENCES.length >= 2, "Egyptian official material");
  assert.ok(INTERNATIONAL_REFERENCES.length >= 2, "international references");
  assert.ok(EGYPT_REFERENCES.some((e) => e.lang === "ar"), "at least one Arabic Egyptian source");
  assert.ok(DIRECTORY.some((e) => e.id === "eda-adr"), "the drug authority reporting channel belongs here");
});
