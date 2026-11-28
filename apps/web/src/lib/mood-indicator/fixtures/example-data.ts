/**
 * ⚠️ EXAMPLE DATA — FOR TESTS ONLY. NOT REAL EVIDENCE, NOT REAL REPORTS. NEVER SEED TO PRODUCTION.
 *
 * Citation URLs, PMIDs, frequency bands and effect scores below are placeholders chosen to exercise the
 * algorithm. They do not describe what prednisolone or caffeine actually do. Real records only come from
 * scripts/mood-research/ingest-label-psychiatric.mjs dry-runs after a human reviewer checks each one.
 */
import type { CommunityReport, ResearchClaim } from "../core.ts";

export const EXAMPLE_DATA_LABEL = "EXAMPLE DATA — tests only";

const base = { subject_type: "medicine_ingredient" as const, subject_key: "example_prednisolone", reviewed_by: "example-reviewer" };

export const EXAMPLE_PREDNISOLONE_CLAIMS: ResearchClaim[] = [
  { ...base, mood: "sleep_disruption", source_type: "dailymed", citation_url: "https://dailymed.nlm.nih.gov/dailymed/EXAMPLE-ONLY", title: "EXAMPLE label section", frequency_band: "common" },
  { ...base, mood: "sleep_disruption", source_type: "pubmed", pmid: "10000001", citation_url: "https://pubmed.ncbi.nlm.nih.gov/10000001/", title: "EXAMPLE RCT", study_design: "rct", sample_size: 200, year: 2020, effect_score: 3 },
  { ...base, mood: "euphoria", source_type: "dailymed", citation_url: "https://dailymed.nlm.nih.gov/dailymed/EXAMPLE-ONLY", title: "EXAMPLE label section", frequency_band: "uncommon" },
  { ...base, mood: "low_mood", source_type: "dailymed", citation_url: "https://dailymed.nlm.nih.gov/dailymed/EXAMPLE-ONLY", title: "EXAMPLE label section", frequency_band: "not_stated" },
  // Rejected on purpose: blog source, unreviewed claim, missing PMID.
  { ...base, mood: "anxiety", source_type: "blog" as never, citation_url: "https://example.com/blog", title: "EXAMPLE blog" },
  { ...base, mood: "anxiety", source_type: "pubmed", pmid: "10000002", citation_url: "https://pubmed.ncbi.nlm.nih.gov/10000002/", title: "EXAMPLE unreviewed", effect_score: 4, reviewed_by: null },
  { ...base, mood: "irritability", source_type: "pubmed", citation_url: "https://pubmed.ncbi.nlm.nih.gov/", title: "EXAMPLE no pmid", effect_score: 2 },
];

export const EXAMPLE_NOW = new Date("2026-11-28T12:00:00Z");

/** 50 deterministic EXAMPLE reports for sleep_disruption: mostly 3s, a few 2/4, two old, one outlier, one spam. */
export function examplePrednisoloneReports(): CommunityReport[] {
  const out: CommunityReport[] = [];
  const pattern = [3, 3, 4, 3, 2, 3, 3, 4, 3, 3];
  for (let i = 0; i < 46; i++) {
    out.push({ score: pattern[i % pattern.length], credibility: 60 + (i % 5) * 5, created_at: new Date(EXAMPLE_NOW.getTime() - (i + 1) * 86_400_000).toISOString(), status: "approved" });
  }
  out.push({ score: 3, credibility: 70, created_at: "2023-01-01T00:00:00Z", status: "approved" });
  out.push({ score: 4, credibility: 70, created_at: "2022-06-01T00:00:00Z", status: "approved" });
  out.push({ score: 0, credibility: 50, created_at: "2026-11-01T00:00:00Z", status: "outlier" });
  out.push({ score: 5, credibility: 0, created_at: "2026-11-02T00:00:00Z", status: "spam", reporter_banned: true });
  return out;
}

/** EXAMPLE food subject (caffeine as a food ingredient) — authority + review placeholders. */
export const EXAMPLE_CAFFEINE_CLAIMS: ResearchClaim[] = [
  { subject_type: "food_ingredient", subject_key: "example_caffeine", mood: "sleep_disruption", source_type: "efsa", citation_url: "https://www.efsa.europa.eu/EXAMPLE-ONLY", title: "EXAMPLE EFSA opinion", effect_score: 3, reviewed_by: "example-reviewer" },
  { subject_type: "food_ingredient", subject_key: "example_caffeine", mood: "sleep_disruption", source_type: "cochrane", pmid: "10000003", citation_url: "https://pubmed.ncbi.nlm.nih.gov/10000003/", title: "EXAMPLE systematic review", study_design: "systematic_review", effect_score: 3.5, reviewed_by: "example-reviewer" },
  { subject_type: "food_ingredient", subject_key: "example_caffeine", mood: "anxiety", source_type: "usda_fdc", citation_url: "https://fdc.nal.usda.gov/EXAMPLE-ONLY", title: "EXAMPLE composition record", reviewed_by: "example-reviewer" },
];
