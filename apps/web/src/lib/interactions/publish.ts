/**
 * Pure publishing logic: turns pharmacist decisions + the dry-run dataset into the static,
 * approved-only file the app reads. Used by scripts/interactions/publish-reviewed.mjs (JSON decisions)
 * and scripts/interactions/publish-from-csv.mjs (Google Sheet export). Nothing here touches Appwrite.
 *
 * Rules (each is unit-tested):
 *  - ONLY rows decided "approve" are published; reject / edit / blank are not.
 *  - Class (WHO-ATC) matches are not published unless explicitly allowed.
 *  - Overrides (severity, summary) are validated: allowed severities only, no dose advice, no "safe" claims.
 *  - An ingredient is "covered" only if the reviewer marked it reviewed AND every candidate involving it
 *    was approved or rejected. So an undecided contraindication can never turn into "No known interaction".
 *  - The output always carries the educational disclaimer.
 */
import { containsDoseAdvice, validateDataset, type DatasetIssue } from "./core.ts";
import type { InteractionDataset, InteractionRecord, Severity } from "./types.ts";

export const INTERACTIONS_DISCLAIMER = {
  en: "Educational information from official sources, not medical advice. It does not cover every possible interaction. Always ask your pharmacist or doctor before starting, stopping or combining medicines, and never change a dose on your own.",
  ar: "معلومات تثقيفية من مصادر رسمية وليست نصيحة طبية، ولا تغطي كل التفاعلات الممكنة. اسأل الصيدلي أو الطبيب دائمًا قبل بدء أي دواء أو إيقافه أو الجمع بين الأدوية، ولا تغيّر الجرعة بنفسك.",
} as const;

export type DecisionStatus = "approve" | "reject" | "edit";

export interface Decision {
  status: DecisionStatus;
  /** Optional overrides, honoured only with status "approve". */
  severity?: Severity;
  clinical_effect?: string;
  note?: string;
}

export interface PublishOptions {
  reviewedBy: string;
  /** YYYY-MM-DD */
  reviewDate: string;
  allowClassMatches?: boolean;
  /** Ingredient keys the reviewer marked as fully reviewed. */
  reviewedIngredients: ReadonlySet<string>;
  now?: Date;
}

export interface PublishResult {
  published: InteractionDataset;
  stats: {
    candidates: number;
    approved: number;
    rejected: number;
    edit_pending: number;
    undecided: number;
    class_approved_skipped: number;
    covered_ingredients: number;
    not_covered_yet: number;
  };
  problems: string[];
}

export const SEVERITIES: readonly Severity[] = ["contraindicated", "major", "moderate", "minor", "not_stated"];

const SAFE_CLAIM = /(?<!\bnot\s)(?<!\bun)\bsafe(?:ly)?\b|\bno\s+(?:known\s+|clinically\s+|significant\s+|major\s+|expected\s+)*(?:risks?|interactions?|dangers?)\b|\brisk[- ]free\b|\bnothing to worry\b|\bharmless\b|\bno (?:need|reason) (?:to|for) (?:worry|concern)\b/i;

/** True when pharmacist-written text asserts safety / absence of interaction. We never publish such claims. */
export function containsSafetyClaim(text: string | null | undefined): boolean {
  return SAFE_CLAIM.test(String(text || ""));
}

export function parseSeverity(raw: string): Severity | null {
  const v = String(raw || "").trim().toLowerCase();
  return (SEVERITIES as readonly string[]).includes(v) ? (v as Severity) : null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (v: string) => {
  if (!DATE_RE.test(v)) return false;
  const t = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === v;
};

export function buildPublished(
  dataset: InteractionDataset,
  decisions: Readonly<Record<string, Decision>>,
  opts: PublishOptions,
): PublishResult {
  const problems: string[] = [];
  if (!String(opts.reviewedBy || "").trim()) problems.push("reviewedBy is required");
  if (!isRealDate(opts.reviewDate || "")) problems.push("reviewDate must be a real date, YYYY-MM-DD");
  const known = new Set(dataset.records.map((r) => r.id));
  for (const id of Object.keys(decisions)) if (!known.has(id)) problems.push(`${id}: decision for unknown record`);

  const approved: InteractionRecord[] = [];
  const stats = { candidates: dataset.records.length, approved: 0, rejected: 0, edit_pending: 0, undecided: 0, class_approved_skipped: 0, covered_ingredients: 0, not_covered_yet: 0 };
  const undecidedIngredients = new Set<string>();

  for (const r of dataset.records) {
    const d = decisions[r.id];
    let decided = false;
    if (!d) stats.undecided += 1;
    else if (d.status === "reject") { stats.rejected += 1; decided = true; }
    else if (d.status === "edit") stats.edit_pending += 1;
    else if (d.status !== "approve") problems.push(`${r.id}: unknown decision status "${String(d.status)}"`);
    else if (d.status === "approve") {
      if (r.match_type === "class" && !opts.allowClassMatches) stats.class_approved_skipped += 1;
      else {
        decided = true;
        let severity = r.severity;
        let basis = r.severity_basis;
        let effect = r.clinical_effect;
        if (d.severity) {
          if (!SEVERITIES.includes(d.severity)) problems.push(`${r.id}: bad severity override`);
          else if (d.severity !== r.severity) { severity = d.severity; basis = `${r.severity_basis}; pharmacist override to ${d.severity}`; }
        }
        if (d.clinical_effect !== undefined && d.clinical_effect.trim()) {
          effect = d.clinical_effect.trim();
          if (containsDoseAdvice(effect)) problems.push(`${r.id}: edited summary contains dose advice`);
          if (containsSafetyClaim(effect)) problems.push(`${r.id}: edited summary makes a safety claim`);
        }
        approved.push({ ...r, severity, severity_basis: basis, clinical_effect: effect, review_status: "approved", reviewed_by: opts.reviewedBy.trim(), last_reviewed: opts.reviewDate });
        stats.approved += 1;
      }
    }
    if (!decided) for (const side of [r.a, r.b]) if (side.type === "medicine_ingredient") undecidedIngredients.add(side.key);
  }

  const all = dataset.coverage?.medicine_ingredient || [];
  const covered = all.filter((k) => opts.reviewedIngredients.has(k) && !undecidedIngredients.has(k)).sort();
  stats.covered_ingredients = covered.length;
  stats.not_covered_yet = all.length - covered.length;
  for (const k of opts.reviewedIngredients) if (!all.includes(k)) problems.push(`${k}: marked reviewed but not an ingredient in the dry run`);

  const usedSources = dataset.sources.filter((s) => s.used && (s.id !== "rxclass_atc" || approved.some((r) => r.match_type === "class")));
  const published: InteractionDataset = {
    schema_version: 1,
    generated_at: (opts.now ?? new Date()).toISOString(),
    disclaimer: { en: INTERACTIONS_DISCLAIMER.en, ar: INTERACTIONS_DISCLAIMER.ar },
    sources: usedSources,
    coverage: { medicine_ingredient: covered },
    records: approved,
  };
  problems.push(...validatePublished(published).map((p) => `${p.id}: ${p.problem}`));
  return { published, stats, problems };
}

/** Everything the app requires of a published file. */
export function validatePublished(ds: InteractionDataset): DatasetIssue[] {
  const issues = validateDataset(ds);
  if (!ds.disclaimer?.en || !ds.disclaimer?.ar || !/not medical advice/i.test(ds.disclaimer.en)) issues.push({ id: "-", problem: "educational disclaimer (en + ar) required" });
  // An empty published set is valid only when the file says so out loud: nothing is publishable until a
  // pharmacist has reviewed it, and the site must be able to load the file and say "under review"
  // instead of treating a missing record as an all-clear.
  if (!ds.records?.length && ds.review_state !== "awaiting_pharmacist_review") issues.push({ id: "-", problem: "no records" });
  for (const r of ds.records || []) {
    if (r.review_status !== "approved") issues.push({ id: r.id, problem: "published records must be approved" });
    for (const f of ["clinical_effect", "management", "mechanism"] as const) {
      if (containsSafetyClaim(r[f])) issues.push({ id: r.id, problem: `${f} makes a safety claim` });
    }
  }
  return issues;
}
