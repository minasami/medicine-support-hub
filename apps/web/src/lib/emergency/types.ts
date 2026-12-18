/**
 * Emergency care (poisoning lookup) — shared types.
 *
 * Hard rules this feature is built around (see docs/EMERGENCY_CARE.md):
 *  - nothing personal is collected, computed or stored: no age, weight, symptoms or "who is this for";
 *  - no dose for a person: no mg/kg, no tablet counts, no calculators;
 *  - no diagnosis language: a section is titled by what you can see, never by a condition name;
 *  - nothing that delays a call: no wait-and-see, no monitoring window, no home remedies, no induced vomiting;
 *  - the words safe / harmless / no risk never appear;
 *  - clinical text renders only after a clinician has signed the exact content (review.ts).
 */

export type EmergencyNumberKind = "ambulance" | "ministry" | "poison_centre";

export type EmergencyNumber = {
  id: string;
  /** Digits only, safe to put after `tel:`. */
  dial: string;
  /** What the person reads, grouped for legibility. */
  display: string;
  labelEn: string;
  labelAr: string;
  /** What this line is actually for. Never claims more than the source supports. */
  purposeEn: string;
  purposeAr: string;
  kind: EmergencyNumberKind;
  /** Governorate or area, for poison centres. */
  whereEn?: string;
  whereAr?: string;
  /** Other published numbers for the same place, shown as plain text. */
  alsoPublished?: string[];
  sources: string[];
  /** ISO date the number was last checked against its sources. */
  verifiedOn: string;
  /** True only after someone actually dialled it and a human answered. */
  callChecked: boolean;
  primary?: boolean;
};

export type ProtocolSectionId =
  | "bleeding"
  | "choking"
  | "unresponsive"
  | "seizure"
  | "allergic_reaction";

export type ProtocolSection = {
  id: ProtocolSectionId;
  /** Titles name what you can see, not a diagnosis. */
  titleEn: string;
  titleAr: string;
  signsEn: string[];
  signsAr: string[];
  stepsEn: string[];
  stepsAr: string[];
  dontsEn: string[];
  dontsAr: string[];
  /** Shown as the closing line of the section. */
  callNowEn: string;
  callNowAr: string;
};

export type OverdoseRiskTier = "high" | "caution";

export type OverdoseRiskRow = {
  /** Ingredient key, normalized the same way as the interactions checker (INN, underscores). */
  key: string;
  labelEn: string;
  labelAr: string;
  tier: OverdoseRiskTier;
  /** What an overdose of this ingredient can do. Mechanism only: no dose, no treatment, no advice. */
  mechanismEn: string;
  mechanismAr: string;
  /** Citation the reviewer confirmed. Null while unreviewed. */
  source: string | null;
  /** Only reviewed rows are ever shown. */
  reviewed: boolean;
};

export type EmergencyProduct = {
  id: string;
  nameAr: string;
  nameEn: string;
  /** Active ingredient text as the catalog holds it (may be empty). */
  ingredients: string;
};

export type RiskFinding = {
  key: string;
  labelAr: string;
  labelEn: string;
  tier: OverdoseRiskTier;
  mechanismAr: string;
  mechanismEn: string;
};

export type RiskAssessment = {
  /** Ingredient keys read from the product's ingredient text. */
  ingredients: string[];
  /** Reviewed rows that match at least one ingredient. */
  findings: RiskFinding[];
  /** Ingredients with no reviewed row — reported as unclassified, never as safe. */
  unclassified: string[];
  /** True when the catalog row carries no usable ingredient text at all. */
  missingIngredientData: boolean;
};
