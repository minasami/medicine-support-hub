/** All data here is EXAMPLE DATA (fixtures). Not clinical information. */
import assert from "node:assert/strict";
import test from "node:test";
import { buildIndex, checkInteractions, medicineItem } from "./core.ts";
import { loadInteractions, resetInteractionsCacheForTesting } from "./dataset.ts";
import { EXAMPLE_DATASET } from "./fixtures/example-data.ts";
import { INTERACTIONS_DISCLAIMER, buildPublished, containsSafetyClaim, validatePublished, type Decision, type PublishOptions } from "./publish.ts";
import type { InteractionDataset } from "./types.ts";

const [R_MAJOR, R_CONTRA, R_FOOD, R_ALCOHOL, R_COND] = EXAMPLE_DATASET.records.slice(0, 5).map((r) => r.id);

function dataset(): InteractionDataset {
  const ds = structuredClone(EXAMPLE_DATASET);
  // Every example record is a pharmacist-unreviewed dry-run candidate here.
  for (const r of ds.records) { r.review_status = "pending_review"; r.last_reviewed = null; r.reviewed_by = null; }
  ds.sources.push({ id: "rxclass_atc", name: "EXAMPLE ATC", url: "https://example.org", license: "EXAMPLE DATA", commercial_use: "unknown", used: true });
  return ds;
}
const opts = (over: Partial<PublishOptions> = {}): PublishOptions => ({
  reviewedBy: "Example Reviewer", reviewDate: "2026-12-01", reviewedIngredients: new Set(), now: new Date("2026-12-01T00:00:00Z"), ...over,
});
const approve = (extra: Partial<Decision> = {}): Decision => ({ status: "approve", ...extra });

test("EXAMPLE DATA: only Approve rows are published; reject/edit/blank are not", () => {
  const { published, stats, problems } = buildPublished(dataset(), {
    [R_MAJOR]: approve(), [R_CONTRA]: { status: "reject" }, [R_FOOD]: { status: "edit" },
  }, opts());
  assert.deepEqual(problems, []);
  assert.deepEqual(published.records.map((r) => r.id), [R_MAJOR]);
  assert.equal(published.records[0].review_status, "approved");
  assert.equal(published.records[0].reviewed_by, "Example Reviewer");
  assert.equal(published.records[0].last_reviewed, "2026-12-01");
  assert.deepEqual({ a: stats.approved, r: stats.rejected, e: stats.edit_pending, u: stats.undecided }, { a: 1, r: 1, e: 1, u: 3 });
});

test("EXAMPLE DATA: class (WHO-ATC) matches are skipped unless explicitly allowed", () => {
  const ds = dataset();
  ds.records[0].match_type = "class";
  const skipped = buildPublished(ds, { [R_MAJOR]: approve(), [R_CONTRA]: approve() }, opts());
  assert.deepEqual(skipped.published.records.map((r) => r.id), [R_CONTRA]);
  assert.equal(skipped.stats.class_approved_skipped, 1);
  assert.ok(!skipped.published.sources.some((s) => s.id === "rxclass_atc"));
  const allowed = buildPublished(ds, { [R_MAJOR]: approve(), [R_CONTRA]: approve() }, opts({ allowClassMatches: true }));
  assert.equal(allowed.published.records.length, 2);
  assert.ok(allowed.published.sources.some((s) => s.id === "rxclass_atc"));
});

test("EXAMPLE DATA: overrides are validated (severity, dose advice, safety claims)", () => {
  const ok = buildPublished(dataset(), { [R_MAJOR]: approve({ severity: "contraindicated", clinical_effect: "EXAMPLE DATA: this combination is not safe to take together." }) }, opts());
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.published.records[0].severity, "contraindicated");
  assert.match(ok.published.records[0].severity_basis, /pharmacist override to contraindicated/);
  assert.equal(ok.published.records[0].clinical_effect, "EXAMPLE DATA: this combination is not safe to take together.");

  const dose = buildPublished(dataset(), { [R_MAJOR]: approve({ clinical_effect: "Reduce the dose to 5 mg." }) }, opts());
  assert.ok(dose.problems.some((p) => /dose advice/.test(p)));
  const safe = buildPublished(dataset(), { [R_MAJOR]: approve({ clinical_effect: "This combination is safe." }) }, opts());
  assert.ok(safe.problems.some((p) => /safety claim/.test(p)));
  const bad = buildPublished(dataset(), { [R_MAJOR]: approve({ severity: "catastrophic" as never }) }, opts());
  assert.ok(bad.problems.some((p) => /bad severity/.test(p)));
});

test("containsSafetyClaim", () => {
  for (const t of ["This is safe.", "perfectly safe", "No known interaction", "no risk", "harmless", "nothing to worry about"]) assert.equal(containsSafetyClaim(t), true, t);
  for (const t of ["not safe with alcohol", "unsafe combination", "safety data are limited", "Monitor INR.", ""]) assert.equal(containsSafetyClaim(t), false, t);
});

test("EXAMPLE DATA: an ingredient is covered only if reviewed AND all its candidates are decided", () => {
  const decisions: Record<string, Decision> = { [R_MAJOR]: approve(), [R_CONTRA]: { status: "reject" }, [R_FOOD]: approve(), [R_ALCOHOL]: approve(), [R_COND]: approve() };
  // example_anticoag also appears in the 6th (pending) record, so it stays uncovered until decided.
  const r1 = buildPublished(dataset(), decisions, opts({ reviewedIngredients: new Set(["example_anticoag", "example_painkiller", "example_antibiotic", "example_statin"]) }));
  assert.deepEqual(r1.published.coverage.medicine_ingredient, ["example_painkiller", "example_statin"]);
  assert.equal(r1.stats.not_covered_yet, 2);
  const sixth = EXAMPLE_DATASET.records[5].id;
  const r2 = buildPublished(dataset(), { ...decisions, [sixth]: { status: "reject" } }, opts({ reviewedIngredients: new Set(["example_anticoag", "example_painkiller", "example_antibiotic", "example_statin"]) }));
  assert.equal(r2.published.coverage.medicine_ingredient?.length, 4);
  // Not marked reviewed => not covered, even if every candidate is decided.
  const r3 = buildPublished(dataset(), { ...decisions, [sixth]: { status: "reject" } }, opts({ reviewedIngredients: new Set(["example_statin"]) }));
  assert.deepEqual(r3.published.coverage.medicine_ingredient, ["example_statin"]);
  // Edit (unfinished) keeps the ingredient uncovered.
  const r4 = buildPublished(dataset(), { ...decisions, [sixth]: { status: "edit" } }, opts({ reviewedIngredients: new Set(["example_anticoag"]) }));
  assert.deepEqual(r4.published.coverage.medicine_ingredient, []);
});

test("EXAMPLE DATA: published file carries the educational disclaimer and passes the app's validation", () => {
  const { published, problems } = buildPublished(dataset(), { [R_MAJOR]: approve() }, opts());
  assert.deepEqual(problems, []);
  assert.equal(published.disclaimer?.en, INTERACTIONS_DISCLAIMER.en);
  assert.match(published.disclaimer!.en, /not medical advice/);
  assert.deepEqual(validatePublished(published), []);
  const noDisclaimer = { ...published, disclaimer: undefined };
  assert.ok(validatePublished(noDisclaimer).some((i) => /disclaimer/.test(i.problem)));
  assert.ok(validatePublished({ ...published, records: [] }).some((i) => /no records/.test(i.problem)));
});

test("EXAMPLE DATA: publishing nothing, unknown ids, missing reviewer or bad date are problems", () => {
  assert.ok(buildPublished(dataset(), {}, opts()).problems.some((p) => /no records/.test(p)));
  assert.ok(buildPublished(dataset(), { nope: approve() }, opts()).problems.some((p) => /unknown record/.test(p)));
  assert.ok(buildPublished(dataset(), { [R_MAJOR]: approve() }, opts({ reviewedBy: " " })).problems.some((p) => /reviewedBy/.test(p)));
  assert.ok(buildPublished(dataset(), { [R_MAJOR]: approve() }, opts({ reviewDate: "1/2/2026" })).problems.some((p) => /reviewDate/.test(p)));
  assert.ok(buildPublished(dataset(), { [R_MAJOR]: approve() }, opts({ reviewedIngredients: new Set(["not_in_dryrun"]) })).problems.some((p) => /not an ingredient/.test(p)));
});

test("EXAMPLE DATA: the app loader accepts a published file and still never says 'safe'", async () => {
  const { published } = buildPublished(dataset(), { [R_MAJOR]: approve() }, opts({ reviewedIngredients: new Set(["example_anticoag"]) }));
  const fake = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
  resetInteractionsCacheForTesting();
  const loaded = await loadInteractions(fake(published));
  assert.ok(loaded);
  const hit = checkInteractions([medicineItem("a", "A", "example_anticoag"), medicineItem("b", "B", "example_painkiller")], loaded!.index);
  assert.equal(hit.hits.length, 1);
  // An unpublished-looking file (no disclaimer) is refused.
  resetInteractionsCacheForTesting();
  assert.equal(await loadInteractions(fake({ ...published, disclaimer: undefined })), null);
  resetInteractionsCacheForTesting();
  void buildIndex;
});

test("hardening: plural / qualified safety claims, bad dates, unknown status (EXAMPLE DATA)", () => {
  for (const t of ["No known interactions", "No interactions expected", "no risks", "No clinically significant interaction", "risk-free"]) assert.equal(containsSafetyClaim(t), true, t);
  for (const t of ["Not safe with alcohol", "unsafe in pregnancy", "safety data are limited", "Interactions are possible"]) assert.equal(containsSafetyClaim(t), false, t);
  const ds = EXAMPLE_DATASET as InteractionDataset;
  const id = ds.records[0].id;
  const base = { reviewedBy: "EXAMPLE reviewer", reviewDate: "2026-02-30", reviewedIngredients: new Set<string>() };
  for (const d of ["2026-02-30", "2026-13-01", "2026-00-10", "2026-01-32", "26-1-1"]) {
    assert.ok(buildPublished(ds, { [id]: { status: "approve" } }, { ...base, reviewDate: d }).problems.some((p) => /real date/.test(p)), d);
  }
  const bad = buildPublished(ds, { [id]: { status: "maybe" as never } }, { ...base, reviewDate: "2026-02-28" });
  assert.ok(bad.problems.some((p) => /unknown decision status/.test(p)));
  const mgmt = { ...ds, records: [{ ...ds.records[0], management: "No known interactions.", review_status: "approved" as const }] };
  assert.ok(validatePublished(mgmt).some((i) => /management makes a safety claim/.test(i.problem)));
});
