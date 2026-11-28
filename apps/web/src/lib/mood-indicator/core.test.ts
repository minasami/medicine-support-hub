import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateFinalScore, communityNumberVisible, ingredientKeysFromScientificName, nextCredibility, scoreChangeAudit, summarizeResearch,
  type CommunityReport,
} from "./core.ts";
import { EXAMPLE_CAFFEINE_CLAIMS, EXAMPLE_NOW, EXAMPLE_PREDNISOLONE_CLAIMS, examplePrednisoloneReports } from "./fixtures/example-data.ts";

const K = "example_prednisolone";
const day = (n: number) => new Date(EXAMPLE_NOW.getTime() - n * 86_400_000).toISOString();
const reports = (n: number, score: number, cred = 80): CommunityReport[] =>
  Array.from({ length: n }, (_, i) => ({ score, credibility: cred, created_at: day(i + 1), status: "approved" as const }));

test("research: no claims → no_data and null score (never invented)", () => {
  const r = summarizeResearch([], K, "anxiety");
  assert.equal(r.score, null);
  assert.equal(r.confidence, "no_data");
  const f = calculateFinalScore(K, "anxiety", { claims: [], reports: [], now: EXAMPLE_NOW });
  assert.equal(f.final_score, null);
  assert.equal(f.badge, "none");
  assert.equal(f.confidence, 0);
});

test("research: blogs, unreviewed claims and studies without PMID are rejected", () => {
  const a = summarizeResearch(EXAMPLE_PREDNISOLONE_CLAIMS, K, "anxiety");
  assert.equal(a.citations.length, 0);
  assert.deepEqual(a.rejected.map((x) => x.reason).sort(), ["not_reviewed", "source_not_allowed"]);
  const i = summarizeResearch(EXAMPLE_PREDNISOLONE_CLAIMS, K, "irritability");
  assert.equal(i.rejected[0].reason, "pmid_required");
});

test("research: label band + RCT → high; label with no stated frequency → low with null score", () => {
  const s = summarizeResearch(EXAMPLE_PREDNISOLONE_CLAIMS, K, "sleep_disruption");
  assert.equal(s.confidence, "high");
  assert.equal(s.score, 3);
  const lm = summarizeResearch(EXAMPLE_PREDNISOLONE_CLAIMS, K, "low_mood");
  assert.equal(lm.score, null);
  assert.equal(lm.confidence, "low");
  const eu = summarizeResearch(EXAMPLE_PREDNISOLONE_CLAIMS, K, "euphoria");
  assert.equal(eu.confidence, "medium");
  assert.equal(eu.score, 2);
});

test("research: citation host must match the source type", () => {
  const bad = summarizeResearch([{ ...EXAMPLE_PREDNISOLONE_CLAIMS[0], citation_url: "https://evil.example/dailymed" }], K, "sleep_disruption");
  assert.equal(bad.rejected[0].reason, "citation_host_mismatch");
});

test("gate: high research alone passes the display gate (not capped at 70) → moderate", () => {
  const f = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: [], now: EXAMPLE_NOW });
  assert.equal(f.confidence, 80);
  assert.equal(f.badge, "moderate");
  assert.equal(f.final_score, 3);
});

test("gate: medium research alone (55) shows no number", () => {
  const f = calculateFinalScore(K, "euphoria", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: [], now: EXAMPLE_NOW });
  assert.equal(f.confidence, 55);
  assert.equal(f.final_score, null);
  assert.equal(f.badge, "none");
});

test("EXAMPLE prednisolone: 50 reports agree with research → high badge; spam excluded; outlier hidden", () => {
  const f = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: examplePrednisoloneReports(), now: EXAMPLE_NOW });
  assert.equal(f.community.reports, 48);
  assert.equal(f.community.hidden_outliers, 1);
  assert.equal(f.community.disagrees_with_high_research, false);
  assert.ok(f.confidence >= 85, `confidence ${f.confidence}`);
  assert.equal(f.badge, "high");
  assert.ok(f.final_score! > 2.9 && f.final_score! < 3.3, `final ${f.final_score}`);
  assert.equal(f.divergence_alert, false);
  assert.ok(communityNumberVisible(f));
});

test("community-only: new reporters (credibility 50) can never pass the gate on their own", () => {
  const f = calculateFinalScore(K, "anxiety", { claims: [], reports: reports(1000, 2, 50), now: EXAMPLE_NOW });
  assert.ok(f.confidence <= 50);
  assert.equal(f.final_score, null);
});

test("community-only: many consistent, credible reporters can pass the gate", () => {
  const f = calculateFinalScore(K, "anxiety", { claims: [], reports: reports(200, 2, 90), now: EXAMPLE_NOW });
  assert.equal(f.badge, "high");
  assert.equal(f.final_score, 2);
});

test("volume: log scale, 10 reports ≈ 0.5, 100 reports = 1.0", () => {
  assert.equal(calculateFinalScore(K, "anxiety", { claims: [], reports: reports(10, 2), now: EXAMPLE_NOW }).community.volume_factor, 0.5);
  assert.equal(calculateFinalScore(K, "anxiety", { claims: [], reports: reports(100, 2), now: EXAMPLE_NOW }).community.volume_factor, 1);
});

test("consistency: scattered reports weigh less than agreeing ones", () => {
  const mixed = [...reports(50, 0), ...reports(50, 5)];
  const f = calculateFinalScore(K, "anxiety", { claims: [], reports: mixed, now: EXAMPLE_NOW });
  assert.equal(f.community.consistency, 0);
  assert.equal(f.weights.community, 0);
});

test("disagreeing with high research needs 3x the volume", () => {
  const agree = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: reports(30, 3), now: EXAMPLE_NOW });
  const disagree = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: reports(30, 0), now: EXAMPLE_NOW });
  const disagree3x = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: reports(90, 0), now: EXAMPLE_NOW });
  assert.equal(disagree.community.disagrees_with_high_research, true);
  assert.ok(disagree.community.volume_factor < agree.community.volume_factor);
  assert.equal(disagree3x.community.volume_factor, agree.community.volume_factor);
  assert.equal(disagree.divergence_alert, true, "big gap is surfaced to reviewers");
});

test("recency: reports older than 2 years lose 20% weight", () => {
  const fresh = calculateFinalScore(K, "anxiety", { claims: [], reports: reports(100, 2), now: EXAMPLE_NOW });
  const old = calculateFinalScore(K, "anxiety", {
    claims: [], now: EXAMPLE_NOW,
    reports: reports(100, 2).map((r) => ({ ...r, created_at: "2023-01-01T00:00:00Z" })),
  });
  assert.ok(old.community.volume_factor < fresh.community.volume_factor);
});

test("hidden outliers do not move the score but raise the divergence alert", () => {
  const outliers: CommunityReport[] = reports(20, 0).map((r) => ({ ...r, status: "outlier" }));
  const f = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: outliers, now: EXAMPLE_NOW });
  assert.equal(f.final_score, 3);
  assert.equal(f.community.hidden_outliers, 20);
  assert.equal(f.divergence_alert, true);
});

test("pending and rejected reports never count", () => {
  const f = calculateFinalScore(K, "anxiety", { claims: [], now: EXAMPLE_NOW, reports: [...reports(50, 4).map((r) => ({ ...r, status: "pending" as const })), ...reports(50, 4).map((r) => ({ ...r, status: "rejected" as const }))] });
  assert.equal(f.community.reports, 0);
  assert.equal(f.community.score, null);
});

test("credibility: never lowered for disagreeing; spam zeroes and bans", () => {
  assert.deepEqual(nextCredibility({ credibility: 50, banned: false }, "outlier"), { credibility: 50, banned: false });
  assert.deepEqual(nextCredibility({ credibility: 98, banned: false }, "approved"), { credibility: 100, banned: false });
  assert.deepEqual(nextCredibility({ credibility: 60, banned: false }, "spam_confirmed"), { credibility: 0, banned: true });
  assert.deepEqual(nextCredibility({ credibility: 0, banned: true }, "approved"), { credibility: 0, banned: true });
});

test("audit: an entry for each visible change, none when unchanged", () => {
  const a = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: [], now: EXAMPLE_NOW });
  const b = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: examplePrednisoloneReports(), now: EXAMPLE_NOW });
  assert.equal(scoreChangeAudit(a, a, "recompute", null), null);
  const e = scoreChangeAudit(a, b, "new_reports", "u1", "approved report");
  assert.equal(e?.reason, "new_reports");
  assert.equal(e?.prev_badge, "moderate");
  assert.equal(e?.next_badge, "high");
  assert.equal(scoreChangeAudit(null, a, "research_update", "u1")?.prev_confidence, 0);
});

test("food subjects use the same algorithm; USDA composition never counts as mood evidence", () => {
  const s = summarizeResearch(EXAMPLE_CAFFEINE_CLAIMS, "example_caffeine", "sleep_disruption");
  assert.equal(s.confidence, "high");
  assert.equal(s.score, 3.3); // (EFSA 3×w2 + Cochrane 3.5×w3) / 5
  const a = summarizeResearch(EXAMPLE_CAFFEINE_CLAIMS, "example_caffeine", "anxiety");
  assert.equal(a.confidence, "no_data");
  assert.equal(a.rejected[0].reason, "composition_only");
});

test("brand → active ingredient keys", () => {
  assert.deepEqual(ingredientKeysFromScientificName("Prednisolone 5 mg"), ["prednisolone"]);
  assert.deepEqual(ingredientKeysFromScientificName("Paracetamol(acetaminophen)+Caffeine"), ["paracetamol", "caffeine"]);
  assert.deepEqual(ingredientKeysFromScientificName("Sertraline Hydrochloride 50mg"), ["sertraline"]);
  assert.deepEqual(ingredientKeysFromScientificName("Pantoprazole (as sodium) 40 mg"), ["pantoprazole"]);
  assert.deepEqual(ingredientKeysFromScientificName(""), []);
});

test("interaction claims are listed separately, never scored as the food's own effect", () => {
  const c = { ...EXAMPLE_CAFFEINE_CLAIMS[0], interaction_with: "example_drug" };
  assert.equal(summarizeResearch([c], "example_caffeine", "sleep_disruption").confidence, "no_data");
});

test("fewer than 10 reviewed reports carry no weight (small groups cannot be backed out of the final score)", () => {
  const f = calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: reports(9, 5, 100), now: EXAMPLE_NOW });
  assert.equal(f.weights.community, 0);
  assert.equal(f.final_score, 3);
  assert.equal(communityNumberVisible(f), false);
});

test("bad database values never poison the score", () => {
  const weird = [
    { ...EXAMPLE_PREDNISOLONE_CLAIMS[1], study_design: "toString" as never },
    { ...EXAMPLE_PREDNISOLONE_CLAIMS[0], frequency_band: "constructor" as never },
    { ...EXAMPLE_PREDNISOLONE_CLAIMS[0], reviewed_by: "   " },
  ];
  const s = summarizeResearch(weird, K, "sleep_disruption");
  assert.ok(s.score === null || Number.isFinite(s.score));
  assert.equal(s.rejected.length, 1);
  const f = calculateFinalScore(K, "anxiety", { claims: [], now: EXAMPLE_NOW, reports: [...reports(20, 2), { score: 2, credibility: NaN, created_at: day(1), status: "approved" }] });
  assert.equal(f.community.reports, 20);
});

test("subject keys keep digits inside names and drop doses", () => {
  assert.deepEqual(ingredientKeysFromScientificName("Vitamin B12 1000 mcg"), ["vitamin_b12"]);
  assert.deepEqual(ingredientKeysFromScientificName("Omega 3 1000mg"), ["omega_3"]);
  assert.deepEqual(ingredientKeysFromScientificName("Diclofenac Potassium 50 mg/2 g"), ["diclofenac"]);
  assert.deepEqual(ingredientKeysFromScientificName("Magnesium Citrate 400 mg"), ["magnesium_citrate"]);
  assert.deepEqual(ingredientKeysFromScientificName("Calcium 500 mg"), ["calcium"]);
  assert.deepEqual(ingredientKeysFromScientificName("Calcium Carbonate 500 mg"), ["calcium_carbonate"]);
  assert.deepEqual(ingredientKeysFromScientificName("Potassium Chloride"), ["potassium_chloride"]);
  assert.deepEqual(ingredientKeysFromScientificName("Levothyroxine Sodium 50 mcg"), ["levothyroxine"]);
});

test("divergence alert needs at least 10 reports", () => {
  const few: CommunityReport[] = reports(9, 0).map((r) => ({ ...r, status: "outlier" }));
  assert.equal(calculateFinalScore(K, "sleep_disruption", { claims: EXAMPLE_PREDNISOLONE_CLAIMS, reports: few, now: EXAMPLE_NOW }).divergence_alert, false);
});
