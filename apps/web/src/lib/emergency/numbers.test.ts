/**
 * Every number is sourced, dated and dialable, and the bogus "poison hotline" that circulates
 * online never appears. Run:
 *   node --experimental-strip-types --test apps/web/src/lib/emergency/numbers.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EMERGENCY_NUMBERS, NUMBERS_CHECKED_ON, POISON_CENTRES, PRIMARY_NUMBERS, telHref } from "./numbers.ts";

test("every number carries its sources and the date it was checked", () => {
  for (const n of EMERGENCY_NUMBERS) {
    assert.ok(n.sources.length > 0, `${n.id} has no source`);
    assert.ok(n.sources.every((s) => /^https:\/\//.test(s)), `${n.id} has a non-https source`);
    assert.match(n.verifiedOn, /^\d{4}-\d{2}-\d{2}$/, `${n.id} verifiedOn`);
    assert.equal(n.verifiedOn, NUMBERS_CHECKED_ON);
    assert.ok(n.labelAr.trim() && n.labelEn.trim(), `${n.id} labels`);
    assert.ok(n.purposeAr.trim() && n.purposeEn.trim(), `${n.id} purpose`);
  }
});

test("every dial string is digits only, so the tel: link cannot be hijacked", () => {
  for (const n of EMERGENCY_NUMBERS) {
    assert.match(n.dial, /^\d{3,15}$/, `${n.id} dial`);
    assert.equal(telHref(n.dial), `tel:${n.dial}`);
  }
});

test("123 and 137 are the two national numbers, in that order", () => {
  const primary = PRIMARY_NUMBERS.map((n) => n.dial);
  assert.deepEqual(primary.slice(0, 2), ["123", "137"]);
  assert.equal(EMERGENCY_NUMBERS.find((n) => n.dial === "123")?.kind, "ambulance");
  assert.equal(EMERGENCY_NUMBERS.find((n) => n.dial === "137")?.kind, "ministry");
});

test("poison centres are listed with a place, and one of them is primary", () => {
  assert.ok(POISON_CENTRES.length >= 3);
  for (const c of POISON_CENTRES) {
    assert.ok(c.whereAr && c.whereEn, `${c.id} needs a place`);
  }
  assert.ok(POISON_CENTRES.some((c) => c.primary));
});

test("the 15151 number that circulates as a poison line is never listed", () => {
  const haystack = JSON.stringify(EMERGENCY_NUMBERS);
  assert.ok(!/15151/.test(haystack));
});

test("no entry claims a human answered until someone has called it", () => {
  assert.ok(EMERGENCY_NUMBERS.every((n) => n.callChecked === false), "flip callChecked only after dialling it");
});
