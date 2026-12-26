/**
 * Invariants for the governorate layer.
 *
 * The page promises that someone in Aswan or Marsa Matruh gets something useful instead of a Cairo
 * number with no explanation, and that nothing local is ever invented. These tests hold that:
 * every one of Egypt's 27 governorates is present, every centre it points at exists in the verified
 * directory, every number carries the evidence rule already enforced there, and no governorate is
 * left with an empty card.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/governorates.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CENTRES_WITHOUT_NUMBER,
  DIRECTORY_CHECKED_ON,
  HOTLINES,
  HOTLINE_BY_ID,
  hostOf,
} from "./directory.ts";
import {
  GOVERNORATES,
  GOVERNORATE_BY_ID,
  centresWithoutNumberForGovernorate,
  governorateNumbers,
  poisonHotlinesForGovernorate,
} from "./governorates.ts";

const EGYPT_GOVERNORATE_COUNT = 27;

test("all 27 governorates are present, once each, in both languages", () => {
  assert.equal(GOVERNORATES.length, EGYPT_GOVERNORATE_COUNT);
  const ids = GOVERNORATES.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length, "governorate ids are unique");
  for (const g of GOVERNORATES) {
    assert.match(g.id, /^[a-z][a-z-]*$/, `${g.id} id shape`);
    assert.ok(g.ar.trim().length >= 3, `${g.id} needs an Arabic name`);
    assert.ok(g.en.trim().length >= 3, `${g.id} needs an English name`);
    assert.ok(g.nearest.length >= 1, `${g.id} must point at at least one centre`);
    assert.equal(GOVERNORATE_BY_ID.get(g.id), g);
  }
});

test("every centre a governorate points at is a real hotline with a published number", () => {
  for (const g of GOVERNORATES) {
    for (const id of g.nearest) {
      const entry = HOTLINE_BY_ID.get(id);
      assert.ok(entry, `${g.id} points at unknown hotline ${id}`);
      assert.equal(entry!.kind, "hotline", `${g.id} points at ${id}, which is not a hotline`);
      assert.ok(entry!.dial, `${g.id} points at ${id}, which has no dial string`);
      assert.equal(entry!.verifiedOn, DIRECTORY_CHECKED_ON, `${id} must carry the check date`);
    }
  }
});

test("every governorate card carries at least one poison centre and never repeats one", () => {
  for (const g of GOVERNORATES) {
    const numbers = poisonHotlinesForGovernorate(g.id);
    assert.ok(numbers.length >= 1, `${g.id} has no poison number`);
    assert.ok(numbers.length <= 4, `${g.id} shows too many numbers for one thumb: ${numbers.length}`);
    assert.equal(new Set(numbers.map((n) => n.id)).size, numbers.length, `${g.id} repeats a number`);
    assert.ok(
      numbers.some((n) => n.id !== "ambulance-123"),
      `${g.id} shows the ambulance and nothing else`,
    );
    for (const n of numbers) {
      assert.ok(n.dial, `${g.id}/${n.id} has no dial string`);
      assert.ok(n.evidenceUrl, `${g.id}/${n.id} has no evidence URL`);
      assert.equal(hostOf(n.evidenceUrl!), hostOf(n.url), `${g.id}/${n.id} evidence must be the organisation's own site`);
    }
  }
});

test("every poison hotline names the governorate it sits in, in both languages", () => {
  const poison = HOTLINES.filter((h) => h.id !== "ambulance-123");
  assert.ok(poison.length >= 5, "the country has more than the three centres we started with");
  for (const h of poison) {
    assert.ok(h.governorateId, `${h.id} needs a governorateId`);
    assert.ok(h.placeAr && h.placeEn, `${h.id} needs a place in both languages`);
  }
});

test("a centre that sits in a governorate is shown under it, not under somewhere else", () => {
  for (const entry of HOTLINES) {
    if (!entry.governorateId || entry.id === "ambulance-123") continue;
    assert.ok(GOVERNORATE_BY_ID.has(entry.governorateId), `${entry.id} names unknown governorate ${entry.governorateId}`);
    const groups = governorateNumbers(entry.governorateId!);
    assert.ok(groups.here.some((e) => e.id === entry.id), `${entry.id} must appear under ${entry.governorateId}`);
  }
});

test("the Cairo advice lines end every governorate's list, so no governorate is left with only a far number", () => {
  for (const g of GOVERNORATES) {
    const numbers = poisonHotlinesForGovernorate(g.id);
    assert.ok(
      numbers.some((n) => n.id === "poison-ain-shams" || n.id === "poison-cairo-university"),
      `${g.id} has no number that answers calls from anywhere`,
    );
  }
});

test("centres with no published number ship as links only, with a reason", () => {
  assert.ok(CENTRES_WITHOUT_NUMBER.length >= 1, "at least one centre publishes no number");
  for (const centre of CENTRES_WITHOUT_NUMBER) {
    assert.equal(centre.dial, undefined, `${centre.id} must not carry a number`);
    assert.equal(centre.evidenceUrl, undefined, `${centre.id} must not claim a number was read`);
    assert.match(centre.url, /^https:\/\//, `${centre.id} url`);
    assert.ok(centre.governorateId && GOVERNORATE_BY_ID.has(centre.governorateId), `${centre.id} governorate`);
    assert.equal(centre.verifiedOn, DIRECTORY_CHECKED_ON, `${centre.id} check date`);
    assert.ok(centre.whyAr.trim().length > 20 && centre.whyEn.trim().length > 20, `${centre.id} needs a reason`);
  }
  // The governorate card must find them, or the reader in that governorate is told the wrong thing.
  for (const centre of CENTRES_WITHOUT_NUMBER) {
    assert.ok(
      centresWithoutNumberForGovernorate(centre.governorateId!).some((c) => c.id === centre.id),
      `${centre.id} is not reachable from its governorate`,
    );
  }
});

test("an unknown governorate id yields nothing rather than a guess", () => {
  assert.deepEqual(governorateNumbers("atlantis"), { here: [], nearby: [], national: [] });
  assert.deepEqual(poisonHotlinesForGovernorate("atlantis"), []);
  assert.deepEqual(centresWithoutNumberForGovernorate("atlantis"), []);
});
