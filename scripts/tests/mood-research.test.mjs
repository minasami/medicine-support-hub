import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { bandFromPercent, dailymedUrl, explicitBand, extractCandidates, topIngredients } from "../mood-research/label-extract.mjs";

// EXAMPLE label text (not a real label).
const LABEL = {
  set_id: "00000000-0000-0000-0000-000000000000",
  openfda: { brand_name: ["EXAMPLE"] },
  adverse_reactions: ["Psychiatric: insomnia (12%), nervousness. Insomnia 16 9 28 12."],
  warnings: ["Patients may experience depression. Avoid foods high in tyramine while taking this drug."],
};

test("explicit band only when the label states it next to the term", () => {
  assert.deepEqual(explicitBand("Psychiatric: insomnia (12%), nervousness.", "insomnia").band, "very_common");
  assert.equal(explicitBand("Insomnia 16 9 28 12.", "insomnia").band, "not_stated");
  assert.equal(explicitBand("Common (≥1/100): insomnia, headache.", "insomnia").band, "common");
  assert.equal(bandFromPercent(0.5), "uncommon");
  assert.equal(bandFromPercent(150), "not_stated");
  assert.equal(explicitBand("Common: nausea, headache, rare: insomnia.", "insomnia").band, "rare");
  assert.equal(explicitBand("Common: insomnia, rare: depression.", "insomnia").band, "common");
  assert.equal(explicitBand("Not known: insomnia.", "insomnia").band, "not_stated");
});

test("candidates are unreviewed, unscored and linked to DailyMed", () => {
  const c = extractCandidates(LABEL, "example_drug");
  assert.ok(c.mood.length >= 3);
  for (const x of c.mood) {
    assert.equal(x.reviewed_by, null);
    assert.equal(x.effect_score, null);
    assert.ok(x.citation_url.startsWith("https://dailymed.nlm.nih.gov/"));
  }
  assert.equal(c.mood.find((x) => x.mood === "sleep_disruption").frequency_band, "very_common");
  assert.equal(c.food[0].subject_key, "tyramine");
  assert.equal(c.food[0].mood_relevance, "needs_review");
  assert.ok(c.food[0].title);
  assert.equal(dailymedUrl("not-a-setid"), null);
  assert.deepEqual(extractCandidates({ ...LABEL, set_id: "x" }, "k"), { mood: [], food: [] });
});

test("top ingredients come from the local catalog", () => {
  const meds = [{ scientific_name: "A+B" }, { scientific_name: "A" }, { scientific_name: "C" }];
  assert.deepEqual(topIngredients(meds, (s) => String(s).split("+").map((x) => x.toLowerCase()), 2), [{ key: "a", products: 2 }, { key: "b", products: 1 }]);
});

test("generated server copy of the mood core is up to date", () => {
  execFileSync(process.execPath, ["scripts/build-mood-core.mjs", "--check"], { stdio: "pipe" });
});
