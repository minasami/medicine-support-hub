/**
 * Interactions checker — shared types.
 *
 * Subject types are a superset of the mood-indicator branch's
 * `medicine_ingredient | food | food_ingredient`, and subject keys use the same
 * lowercase snake_case convention (see ./keys.ts), so both features can share
 * ingredient/food identifiers.
 */

export type SubjectType =
  | "medicine_ingredient"
  | "food"
  | "food_ingredient"
  | "alcohol"
  | "supplement"
  | "condition"
  | "lab_test";

export type InteractionKind =
  | "drug_drug"
  | "drug_food"
  | "drug_alcohol"
  | "drug_supplement"
  | "drug_condition"
  | "drug_lab";

export type Severity = "contraindicated" | "major" | "moderate" | "minor" | "not_stated";

/** Most severe first. */
export const SEVERITY_ORDER: readonly Severity[] = ["contraindicated", "major", "moderate", "minor", "not_stated"];

export type ReviewStatus = "pending_review" | "approved" | "rejected";

export interface SubjectRef {
  type: SubjectType;
  /** Normalized key, e.g. "warfarin", "grapefruit", "pregnancy". */
  key: string;
}

export type CitationSource = "fda_label" | "openfda" | "dailymed" | "rxnorm" | "pubmed" | "cochrane" | "nih_ods";

export interface Citation {
  source: CitationSource;
  url: string;
  title?: string;
  /** Label section the excerpt came from, e.g. "drug_interactions". */
  section?: string;
  set_id?: string;
  pmid?: string;
  /** Label effective date (YYYYMMDD) or publication year. */
  effective?: string;
  license: string;
}

export interface InteractionRecord {
  /** Deterministic id: `${kind}:${a.type}:${a.key}|${b.type}:${b.key}` (a/b sorted). */
  id: string;
  kind: InteractionKind;
  a: SubjectRef;
  b: SubjectRef;
  severity: Severity;
  /** How the severity was assigned (e.g. "label_section:contraindications"). Never a guess. */
  severity_basis: string;
  /** Verbatim or near-verbatim text from the source; null when the source does not say. */
  mechanism: string | null;
  clinical_effect: string | null;
  /** Educational management text from the source. Dose-specific text is removed. */
  management: string | null;
  /** Verbatim excerpt the record was built from. */
  source_excerpt: string;
  citations: Citation[];
  /** ISO date of pharmacist review; null until reviewed. */
  last_reviewed: string | null;
  review_status: ReviewStatus;
  reviewed_by?: string | null;
  /** "name" = the other subject is named in the source; "class" = matched through a drug class. */
  match_type: "name" | "class";
  /**
   * Where the warning text comes from: "label_sentence" (the label's own sentence, quoted verbatim) or
   * "written_from_row" (a MedS Hub summary of the label's table row, with the row quoted verbatim in
   * source_excerpt). The UI must never present the second kind as the label's own sentence.
   */
  source_kind?: "label_sentence" | "written_from_row";
  flags?: string[];
  /**
   * How the claim was checked. `method` starting with "summary" means the warning was written from the
   * label's table row and the row is quoted verbatim in source_excerpt, so the UI must not present it
   * as the label's own sentence.
   */
  verification?: {
    method?: string;
    checked_on?: string;
    label_set_id?: string;
    label_effective?: string;
    label_name?: string;
    claim_text?: string;
    excerpt?: string;
    row_text?: string;
  };
}

export interface SourceLicense {
  id: string;
  name: string;
  url: string;
  license: string;
  commercial_use: "allowed" | "not_allowed" | "unknown";
  used: boolean;
  note?: string;
}

export interface InteractionCandidate {
  a: string;
  b: string;
  severity_hint?: string;
  /** Source-grounding state of a staged pair. "awaiting_pharmacist_review" is the default for a pair nobody has classified yet. */
  review:
    | "awaiting_pharmacist_review"
    | "grounded_pending_approval"
    | "borderline_source"
    | "no_source_statement";
}

export interface InteractionDataset {
  schema_version: 1;
  /** Present when nothing is publishable yet: the file carries the review queue, not clinical answers. */
  review_state?: "awaiting_pharmacist_review";
  review_note?: string;
  candidates?: InteractionCandidate[];
  generated_at: string;
  /** Present on published files; the UI always shows its own disclaimer too. */
  disclaimer?: { en: string; ar: string };
  sources: SourceLicense[];
  /** Subject keys whose official sources were actually checked (per type). */
  coverage: Partial<Record<SubjectType, string[]>>;
  records: InteractionRecord[];
}

/** Compile-time check: every mood-indicator subject type is also an interactions subject type. */
import type { SubjectType as MoodSubjectType } from "../mood-indicator/core.ts";
export type MoodSubjectTypesAreCompatible = MoodSubjectType extends SubjectType ? true : never;
export const MOOD_SUBJECT_TYPES_COMPATIBLE: MoodSubjectTypesAreCompatible = true;
