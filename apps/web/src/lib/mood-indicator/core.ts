/**
 * Mood indicator — pure, dependency-free core (research layer + community layer + confidence gate).
 *
 * CANONICAL COPY. functions/mood-indicator-service/src/mood-core.js mirrors this logic in plain JS
 * (Appwrite functions deploy only their own folder and run node-18). scripts/tests/mood-core-parity.test.mjs
 * runs both against the same inputs and fails if they drift.
 *
 * Subject-agnostic: a "subject" is an active medicine ingredient, a food, or a food ingredient.
 * Everything uses ONE 0–5 scale: 0 = no mood effect, 5 = very frequent / strong effect.
 *
 * Deliberate changes from the original prompt (see docs/MOOD_INDICATOR.md):
 *  - research and community share the 0–5 scale (the prompt mixed 0–100 with 0–5);
 *  - high-quality research alone can pass the display gate (weight 0.80, not capped at 0.70);
 *  - reporter credibility is NEVER lowered for disagreeing with the current score. Rare, real adverse
 *    reactions disagree with the consensus by definition. Only moderator-confirmed spam/fake lowers it;
 *  - outliers are hidden from the score (never deleted) and surface as divergence alerts for reviewers.
 */

export const MOODS = ["anxiety", "low_mood", "irritability", "sleep_disruption", "euphoria"] as const;
export type Mood = (typeof MOODS)[number];

export const SUBJECT_TYPES = ["medicine_ingredient", "food", "food_ingredient"] as const;
export type SubjectType = (typeof SUBJECT_TYPES)[number];

/** Only these sources may back a research claim. No blogs, forums or social media. */
export const RESEARCH_SOURCE_TYPES = [
  "fda_label", // FDA prescribing information (via openFDA / Drugs@FDA)
  "dailymed", // NLM DailyMed SPL
  "ema_smpc", // EMA Summary of Product Characteristics
  "pubmed", // peer-reviewed study indexed in PubMed (PMID required)
  "cochrane", // Cochrane systematic review (PMID required)
  "efsa", // EFSA scientific opinion (foods)
  "nih_ods", // NIH Office of Dietary Supplements fact sheet (foods / supplements)
  "fda_food_drug", // FDA food–drug interaction guidance
  "usda_fdc", // USDA FoodData Central — COMPOSITION ONLY, never a mood claim on its own
] as const;
export type ResearchSourceType = (typeof RESEARCH_SOURCE_TYPES)[number];

const LABEL_SOURCES: readonly ResearchSourceType[] = ["fda_label", "dailymed", "ema_smpc"];
const STUDY_SOURCES: readonly ResearchSourceType[] = ["pubmed", "cochrane"];
const AUTHORITY_SOURCES: readonly ResearchSourceType[] = ["efsa", "nih_ods", "fda_food_drug"];

export const FREQUENCY_BANDS = ["very_common", "common", "uncommon", "rare", "very_rare", "not_stated"] as const;
export type FrequencyBand = (typeof FREQUENCY_BANDS)[number];

/** Label frequency band → 0–5 (CIOMS bands: ≥10%, 1–10%, 0.1–1%, 0.01–0.1%, <0.01%). A rule, not an invented score. */
export const FREQUENCY_SCORE: Record<Exclude<FrequencyBand, "not_stated">, number> = {
  very_common: 4,
  common: 3,
  uncommon: 2,
  rare: 1,
  very_rare: 0.5,
};

export const STUDY_DESIGNS = ["label", "meta_analysis", "systematic_review", "rct", "cohort", "case_control", "case_series", "authority_opinion"] as const;
export type StudyDesign = (typeof STUDY_DESIGNS)[number];

const DESIGN_WEIGHT: Record<StudyDesign, number> = {
  meta_analysis: 3,
  systematic_review: 3,
  label: 2,
  rct: 2,
  authority_opinion: 2,
  cohort: 1,
  case_control: 1,
  case_series: 0.5,
};

export type ResearchClaim = {
  subject_type: SubjectType;
  subject_key: string;
  mood: Mood;
  source_type: ResearchSourceType;
  citation_url: string;
  title: string;
  pmid?: string | null;
  quote?: string | null;
  frequency_band?: FrequencyBand | null;
  study_design?: StudyDesign | null;
  sample_size?: number | null;
  year?: number | null;
  /** 0–5, assigned by a human reviewer from the study's reported effect. Null = not scored. */
  effect_score?: number | null;
  /** Null until a human reviewer has checked the claim against its source. Unreviewed claims never count. */
  reviewed_by?: string | null;
  /** Food–medicine interaction: the other subject key (e.g. "phenelzine" for a tyramine claim). */
  interaction_with?: string | null;
};

export type ResearchConfidence = "high" | "medium" | "low" | "no_data";

export type ResearchSummary = {
  score: number | null;
  confidence: ResearchConfidence;
  studies: number;
  labels: number;
  citations: ResearchClaim[];
  rejected: { claim: ResearchClaim; reason: string }[];
};

const PMID = /^[1-9][0-9]{0,8}$/;
const ALLOWED_HOSTS: Record<ResearchSourceType, RegExp> = {
  fda_label: /(^|\.)(fda\.gov|api\.fda\.gov|accessdata\.fda\.gov)$/,
  dailymed: /(^|\.)dailymed\.nlm\.nih\.gov$/,
  ema_smpc: /(^|\.)ema\.europa\.eu$/,
  pubmed: /(^|\.)(pubmed\.ncbi\.nlm\.nih\.gov|ncbi\.nlm\.nih\.gov)$/,
  cochrane: /(^|\.)(cochranelibrary\.com|pubmed\.ncbi\.nlm\.nih\.gov)$/,
  efsa: /(^|\.)(efsa\.europa\.eu|efsa\.onlinelibrary\.wiley\.com)$/,
  nih_ods: /(^|\.)ods\.od\.nih\.gov$/,
  fda_food_drug: /(^|\.)fda\.gov$/,
  usda_fdc: /(^|\.)fdc\.nal\.usda\.gov$/,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Why a claim cannot be used, or null if it is acceptable. */
export function claimProblem(c: ResearchClaim): string | null {
  if (!c || typeof c !== "object") return "invalid";
  if (!(RESEARCH_SOURCE_TYPES as readonly string[]).includes(c.source_type)) return "source_not_allowed";
  if (!(MOODS as readonly string[]).includes(c.mood)) return "unknown_mood";
  let host = "";
  try {
    const u = new URL(c.citation_url);
    if (u.protocol !== "https:") return "citation_not_https";
    host = u.hostname.toLowerCase();
  } catch {
    return "citation_missing";
  }
  if (!ALLOWED_HOSTS[c.source_type].test(host)) return "citation_host_mismatch";
  if (STUDY_SOURCES.includes(c.source_type) && !PMID.test(String(c.pmid ?? ""))) return "pmid_required";
  if (c.source_type === "usda_fdc") return "composition_only";
  if (typeof c.reviewed_by !== "string" || !c.reviewed_by.trim()) return "not_reviewed";
  return null;
}

function claimScore(c: ResearchClaim): number | null {
  if (LABEL_SOURCES.includes(c.source_type)) {
    const band = c.frequency_band;
    if (!band || band === "not_stated" || !Object.hasOwn(FREQUENCY_SCORE, band)) return null;
    return FREQUENCY_SCORE[band as keyof typeof FREQUENCY_SCORE];
  }
  if (typeof c.effect_score === "number" && Number.isFinite(c.effect_score)) return clamp(c.effect_score, 0, 5);
  return null;
}

function claimDesign(c: ResearchClaim): StudyDesign {
  if (LABEL_SOURCES.includes(c.source_type)) return "label";
  if (AUTHORITY_SOURCES.includes(c.source_type)) return "authority_opinion";
  if (c.source_type === "cochrane") return c.study_design === "meta_analysis" ? "meta_analysis" : "systematic_review";
  return c.study_design && c.study_design !== "label" && Object.hasOwn(DESIGN_WEIGHT, c.study_design) ? c.study_design : "cohort";
}

/** Research layer for ONE subject + mood. No valid claims → score null, "no_data". Never invents a number. */
export function summarizeResearch(claims: readonly ResearchClaim[], subjectKey: string, mood: Mood): ResearchSummary {
  const citations: ResearchClaim[] = [];
  const rejected: { claim: ResearchClaim; reason: string }[] = [];
  for (const c of claims) {
    if (c.subject_key !== subjectKey || c.mood !== mood) continue;
    if (c.interaction_with) continue; // food–medicine interactions are listed separately, never scored as a base effect
    const problem = claimProblem(c);
    if (problem) rejected.push({ claim: c, reason: problem });
    else citations.push(c);
  }
  let wSum = 0;
  let sSum = 0;
  let labels = 0;
  let studies = 0;
  let strongReview = false;
  let scoredLabel = false;
  let rcts = 0;
  for (const c of citations) {
    const design = claimDesign(c);
    if (design === "label") labels += 1;
    else studies += 1;
    const s = claimScore(c);
    if (s == null) continue;
    const w = DESIGN_WEIGHT[design];
    wSum += w;
    sSum += w * s;
    if (design === "meta_analysis" || design === "systematic_review") strongReview = true;
    if (design === "label") scoredLabel = true;
    if (design === "rct") rcts += 1;
  }
  if (!citations.length) return { score: null, confidence: "no_data", studies: 0, labels: 0, citations, rejected };
  const score = wSum > 0 ? round2(sSum / wSum) : null;
  let confidence: ResearchConfidence = "low";
  if (score == null) confidence = "low"; // evidence exists but no frequency/effect size → shown as text only
  else if (strongReview || (scoredLabel && rcts >= 1)) confidence = "high";
  else if (scoredLabel || rcts >= 2) confidence = "medium";
  return { score, confidence, studies, labels, citations, rejected };
}

export const RESEARCH_WEIGHT: Record<ResearchConfidence, number> = { high: 0.8, medium: 0.55, low: 0.3, no_data: 0 };

export const REPORT_STATUSES = ["pending", "approved", "rejected", "outlier", "spam"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export type CommunityReport = {
  /** 0–5 for the mood being scored. */
  score: number;
  /** Reporter credibility 0–100 at scoring time. */
  credibility: number;
  created_at: string;
  status: ReportStatus;
  reporter_banned?: boolean;
};

export type Badge = "none" | "moderate" | "high";

export type FinalScoreResult = {
  subject_key: string;
  mood: Mood;
  research: { score: number | null; confidence: ResearchConfidence; studies: number; labels: number };
  community: { score: number | null; reports: number; hidden_outliers: number; consistency: number; volume_factor: number; mean_credibility: number; disagrees_with_high_research: boolean };
  weights: { research: number; community: number };
  /** 0–100. */
  confidence: number;
  /** Combined score, ONLY when confidence ≥ 65. */
  final_score: number | null;
  badge: Badge;
  /** Reviewer-only signal: community (incl. hidden outliers) differs from research by > 2 points. */
  divergence_alert: boolean;
};

export const GATE_MODERATE = 65;
export const GATE_HIGH = 85;
export const RECENCY_DAYS = 730;
export const RECENCY_FACTOR = 0.8;
export const DISAGREE_THRESHOLD = 1.5;
export const DISAGREE_VOLUME_DIVISOR = 3;
export const DIVERGENCE_ALERT = 2;
export const MIN_REPORTS_FOR_COMMUNITY_NUMBER = 10;

function recency(createdAt: string, now: Date): number {
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t)) return RECENCY_FACTOR;
  return (now.getTime() - t) / 86_400_000 > RECENCY_DAYS ? RECENCY_FACTOR : 1;
}

/**
 * The confidence algorithm. Pure: the caller loads the subject's claims and reports.
 * `calculateFinalScore(subjectKey, mood, { claims, reports, now })`.
 */
export function calculateFinalScore(
  subjectKey: string,
  mood: Mood,
  data: { claims: readonly ResearchClaim[]; reports: readonly CommunityReport[]; now?: Date },
): FinalScoreResult {
  const now = data.now ?? new Date();
  const research = summarizeResearch(data.claims, subjectKey, mood);
  const wR = research.score == null ? 0 : RESEARCH_WEIGHT[research.confidence];

  const valid = (r: CommunityReport) => !r.reporter_banned && Number.isFinite(r.score) && Number.isFinite(r.credibility);
  const usable = data.reports.filter((r) => r.status === "approved" && valid(r));
  const outliers = data.reports.filter((r) => r.status === "outlier" && valid(r));

  let volume = 0; // Σ recency
  let wSum = 0; // Σ recency × credibility
  let sSum = 0;
  for (const r of usable) {
    const rec = recency(r.created_at, now);
    const cred = clamp(r.credibility, 0, 100) / 100;
    volume += rec;
    wSum += rec * cred;
    sSum += rec * cred * clamp(r.score, 0, 5);
  }
  const cAvg = wSum > 0 ? sSum / wSum : null;
  let variance = 0;
  if (cAvg != null) {
    for (const r of usable) {
      const w = recency(r.created_at, now) * (clamp(r.credibility, 0, 100) / 100);
      variance += w * (clamp(r.score, 0, 5) - cAvg) ** 2;
    }
    variance /= wSum;
  }
  const consistency = cAvg == null ? 0 : clamp(1 - Math.sqrt(variance) / 2.5, 0, 1);
  const disagrees = cAvg != null && research.score != null && research.confidence === "high" && Math.abs(cAvg - research.score) > DISAGREE_THRESHOLD;
  const effVolume = disagrees ? volume / DISAGREE_VOLUME_DIVISOR : volume;
  const volumeFactor = effVolume >= 1 ? clamp(Math.log10(effVolume) / 2, 0, 1) : 0;
  const meanCred = volume > 0 ? wSum / volume : 0;
  // Below MIN_REPORTS_FOR_COMMUNITY_NUMBER the community has NO weight, so the public final score can never
  // be used to back out a handful of individual answers.
  const wC = cAvg == null || usable.length < MIN_REPORTS_FOR_COMMUNITY_NUMBER ? 0 : (1 - wR) * consistency * volumeFactor * meanCred;

  const total = wR + wC;
  const combined = total > 0 ? ((research.score ?? 0) * wR + (cAvg ?? 0) * wC) / total : null;
  const confidence = Math.round(clamp(total, 0, 1) * 100);
  const badge: Badge = confidence >= GATE_HIGH ? "high" : confidence >= GATE_MODERATE ? "moderate" : "none";

  // Divergence: compare research with ALL non-spam community signal, including hidden outliers.
  let divergence = false;
  if (research.score != null) {
    const all = [...usable, ...outliers];
    if (all.length >= MIN_REPORTS_FOR_COMMUNITY_NUMBER) { // same 10-report floor as every public community signal
      const avgAll = all.reduce((a, r) => a + clamp(r.score, 0, 5), 0) / all.length;
      divergence = Math.abs(avgAll - research.score) > DIVERGENCE_ALERT;
    }
  }

  return {
    subject_key: subjectKey,
    mood,
    research: { score: research.score, confidence: research.confidence, studies: research.studies, labels: research.labels },
    community: {
      score: cAvg == null ? null : round2(cAvg),
      reports: usable.length,
      hidden_outliers: outliers.length,
      consistency: round2(consistency),
      volume_factor: round2(volumeFactor),
      mean_credibility: round2(meanCred * 100),
      disagrees_with_high_research: disagrees,
    },
    weights: { research: round2(wR), community: round2(wC) },
    confidence,
    final_score: badge === "none" || combined == null ? null : round2(combined),
    badge,
    divergence_alert: divergence,
  };
}

/** Whether the community bar may print a number (aggregate only, never individual reports). */
export function communityNumberVisible(r: Pick<FinalScoreResult, "community">): boolean {
  return r.community.score != null && r.community.reports >= MIN_REPORTS_FOR_COMMUNITY_NUMBER;
}

// ---------------------------------------------------------------------------
// Reporter credibility — moderation outcomes only. Agreement with the score is never an input.
// ---------------------------------------------------------------------------
export const CREDIBILITY_START = 50;
export type CredibilityEvent = "approved" | "rejected" | "outlier" | "spam_confirmed";
export type Credibility = { credibility: number; banned: boolean };

export function nextCredibility(cur: Credibility, event: CredibilityEvent): Credibility {
  if (cur.banned) return { credibility: 0, banned: true };
  switch (event) {
    case "approved":
      return { credibility: clamp(cur.credibility + 5, 0, 100), banned: false };
    case "rejected": // off-topic / unreadable / policy; not a judgement on what the person felt
      return { credibility: clamp(cur.credibility - 2, 0, 100), banned: false };
    case "outlier": // hidden from the score, kept for review; NO penalty (could be a rare real reaction)
      return { ...cur };
    case "spam_confirmed":
      return { credibility: 0, banned: true };
  }
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------
export const AUDIT_REASONS = ["research_update", "new_reports", "moderation", "credibility_change", "recompute"] as const;
export type AuditReason = (typeof AUDIT_REASONS)[number];

export type ScoreAudit = {
  subject_key: string;
  mood: Mood;
  reason: AuditReason;
  prev_final: number | null;
  next_final: number | null;
  prev_confidence: number;
  next_confidence: number;
  prev_badge: Badge;
  next_badge: Badge;
  actor_id: string | null;
  detail: string;
};

/** An audit entry for every visible change (final score, confidence or badge); null when nothing changed. */
export function scoreChangeAudit(
  prev: Pick<FinalScoreResult, "final_score" | "confidence" | "badge"> | null,
  next: FinalScoreResult,
  reason: AuditReason,
  actorId: string | null,
  detail = "",
): ScoreAudit | null {
  const p = prev ?? { final_score: null, confidence: 0, badge: "none" as Badge };
  if (p.final_score === next.final_score && p.confidence === next.confidence && p.badge === next.badge) return null;
  return {
    subject_key: next.subject_key,
    mood: next.mood,
    reason,
    prev_final: p.final_score,
    next_final: next.final_score,
    prev_confidence: p.confidence,
    next_confidence: next.confidence,
    prev_badge: p.badge,
    next_badge: next.badge,
    actor_id: actorId,
    detail: detail.slice(0, 500),
  };
}

// ---------------------------------------------------------------------------
// Subject keys. Egyptian brands map to their active ingredient(s) via scientific_name.
// ---------------------------------------------------------------------------
const SALT_WORDS = /\b(hydrochloride|hcl|sodium|potassium|calcium|magnesium|maleate|mesylate|besylate|besilate|succinate|tartrate|citrate|sulfate|sulphate|phosphate|acetate|fumarate|bromide|monohydrate|dihydrate|trihydrate|anhydrous|as)\b/g;
const INORGANIC_ANIONS = new Set(["carbonate", "chloride", "oxide", "hydroxide", "gluconate", "lactate", "bicarbonate", "iodide", "fluoride", "glycinate", "aspartate", "orotate", "pidolate"]);
const DOSE = /\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|g|ml|iu|%|units?|million|mio)(?![a-z])/i;

/** Normalised key: lowercase, no salts or doses; digits inside names are kept (vitamin_b12, omega_3). */
export function subjectKey(raw: string): string {
  let t = String(raw || "").toLowerCase().replace(/\(.*?\)/g, " ");
  const dose = t.search(DOSE);
  if (dose >= 0) t = t.slice(0, dose);
  const tidy = (v: string) => v.replace(/[^a-z0-9\s-]/g, " ").trim().replace(/\s+/g, "_").replace(/^[^a-z]+|[_-]+$/g, "").slice(0, 64);
  const stripped = tidy(t.replace(SALT_WORDS, " "));
  // "Calcium carbonate", "Potassium chloride", "Magnesium citrate", "Calcium": the mineral IS the ingredient.
  const onlyAnions = !stripped || stripped.split("_").every((w) => INORGANIC_ANIONS.has(w));
  return onlyAnions ? tidy(t.replace(/\b(as|anhydrous|monohydrate|dihydrate|trihydrate)\b/g, " ")) : stripped;
}

/** "Prednisolone 5 mg" → ["prednisolone"]; "Paracetamol(acetaminophen)+Caffeine" → ["paracetamol", "caffeine"]. */
export function ingredientKeysFromScientificName(scientificName: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const part of String(scientificName || "").split(/\s*(?:\+|\/|,|&|\band\b)\s*/i)) {
    const k = subjectKey(part);
    if (k && k.length >= 3) out.add(k);
  }
  return [...out].slice(0, 6);
}

export const SUBJECT_KEY_PATTERN = /^[a-z][a-z0-9_-]{1,63}$/;
