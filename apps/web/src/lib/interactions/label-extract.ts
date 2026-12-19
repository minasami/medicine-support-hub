/**
 * Pure extraction of interaction candidates from official label text
 * (FDA SPL sections as returned by openFDA /drug/label). Used by the ingestion
 * script; unit-tested with EXAMPLE label text.
 *
 * Nothing here invents an interaction: a candidate exists only when the label of
 * one subject names the other subject (or a drug class it belongs to). Severity is
 * assigned by fixed, documented rules from the label section and wording, and
 * every candidate starts as `pending_review` for pharmacist sign-off.
 */
import { containsDoseAdvice, kindFor, recordId, redactDoseText, severityRank } from "./core.ts";
import type { Citation, InteractionRecord, Severity, SubjectRef } from "./types.ts";

export interface Matcher {
  subject: SubjectRef;
  regex: RegExp;
  matchType: "name" | "class";
  /** Label sections this matcher applies to. */
  sections: readonly string[];
  /** For class matches: the class phrase key, recorded in flags. */
  classKey?: string;
  /** For name matchers: the subject's synonym names, used to check label enumerations. */
  names?: readonly string[];
}

export interface LabelDoc {
  ingredientKey: string;
  sections: Record<string, string | undefined>;
  /** Citation without `section` (added per excerpt). */
  citation: Citation;
}

export interface ExcludedMention {
  label: string;
  other: string;
  section: string;
  reason: "negative_statement" | "no_coadministration_context" | "population_section_not_restrictive" | "hypersensitivity_statement" | "condition_without_caution_wording" | "lab_section_none" | "coadministration_recommended" | "cross_reference_only" | "contraindication_is_about_another_combination" | "class_phrase_enumerates_other_members";
  sentence: string;
}

const NEGATIVE = /\bno (?:clinically )?(?:significant|relevant|meaningful|important|apparent|notable)\b|\bdid not (?:alter|affect|change|increase|decrease|significantly)\b|\bhad no (?:clinically |significant )?(?:effect|influence)\b|\bnot (?:clinically )?(?:significant|meaningful|relevant)\b|\bno (?:dose|dosage) adjustment\b|\bno (?:pharmacokinetic )?interaction\b|\bwere not (?:affected|altered)\b|\b(?:dose|dosage) adjustments? (?:is |are )?not (?:recommended|needed|necessary|required)\b|\bwithout (?:a )?(?:dose|dosage) adjustment\b|\bno contraindications?\b|\bnot a reason to\b|\bno evidence of\b|\bno (?:drug-related )?(?:findings|teratogenicity)\b|\bwere not observed\b|\bnot (?:been )?(?:shown to be )?(?:teratogenic|embryotoxic)\b/i;
/**
 * Sentences that recommend giving the two together (pretreatment, premedication) describe the opposite
 * of an interaction and must never become a candidate.
 */
const PRETREATMENT = /\bpretreat|\bpre-?medicat|\bpatients? should (?:receive|be given|be pretreated)\b|\bshould be administered (?:prior to|before)\b/i;
/** For a condition subject only "contraindicated" is a contraindication; OTC "do not use" wording is not. */
const CONTRA_STRICT = /\bcontraindicated\b/i;
/** A cross-reference to another product's Contraindications section carries no content about this pair. */
const CROSS_REFERENCE = /\brefer to the (?:contraindications?|package insert|prescribing information|full prescribing)|\bfor (?:more |further )?information (?:about|on) (?:the )?contraindications?\b|\brefer to (?:their|the) (?:contraindications?|package inserts?)\b/i;
/** A PLR row about a fixed combination product ("Combination Therapy with X and Y") is not an interaction. */
const COMBINATION_PRODUCT = /^\s*(?:\d+(\.\d+)*\s*)?combination therapy with\b/i;
/**
 * Narrower co-administration wording for condition subjects: it must name another drug being given,
 * not the loose "in patients taking" that appears in ordinary condition warnings.
 */
const COADMIN_DRUG = /\bco-?administ(?:er|rat)|\bconcomitant(?:ly)?\b|\bin combination with\b|\bcombined (?:use|therapy|administration) with\b/i;
const HYPERSENSITIVITY = /\bhypersensitiv|\ballerg|\banaphyla|\bcross-?(?:reactiv|sensitiv)/i;
const COADMIN = /\bconcomit|\bco-?administ|\bin combination\b|\bcombined\b|\btogether\b|\btaking\b|\breceiving\b|\bwith (?:the )?use of\b|\bconcurrent|\bused with\b|\bgiven with\b|\bin patients (?:on|taking|treated)\b/i;
const CONTRA_WORDS = /\bcontraindicated\b|\bmust not\b|\bdo not (?:co-?administer|use|take|initiate)\b/i;
const MAJOR_WORDS = /\bavoid\b|\bnot recommended\b|\bserious\b|\bfatal\b|\blife-threatening\b|\bdeath\b/i;
const POPULATION_RESTRICTIVE = /\bcontraindicated\b|\bfetal harm\b|\bfetal toxicity\b|\bembryo-?fetal toxicity\b|\bnot recommended\b|\bdiscontinue (?:breast|nursing)|\bnot to breast-?feed\b|\bavoid\b|\bdo not breast-?feed\b|\bdo not use\b|\bmust not\b/i;
const CONDITION_CAUTION = /\bcontraindicated\b|\bavoid\b|\bnot recommended\b|\bshould not\b|\bcaution\b|\bdiscontinu|\bdo not\b|\bmust not\b/i;
const MECHANISM = /\bCYP\s?\d|\bP-?gp\b|\bP-glycoprotein\b|\binhibit|\binduc(?:e|er|ers|tion)\b|\bchelat|\babsorption\b|\bprotein binding\b|\badditive\b|\bsynergis|\bpharmacodynamic|\bpharmacokinetic|\bmetaboli[sz]|\bclearance\b|\bexcretion\b|\bserotonergic\b|\bQT\b|\bOATP|\bUGT\d|\bvitamin K antagonis/i;
const MANAGEMENT = /\bmonitor|\bavoid\b|\bconsider\b|\bdiscontinu|\bseparate\b|\bcaution\b|\bconsult\b|\bnot recommended\b|\bdo not\b|\bshould not\b|\bwatch for\b|\bcounsel\b|\badvise\b/i;

/** Population sections and the condition keys they may produce. */
const POPULATION_SECTIONS: Record<string, readonly string[]> = {
  pregnancy: ["pregnancy"],
  lactation: ["breastfeeding"],
  nursing_mothers: ["breastfeeding"],
  pregnancy_or_breast_feeding: ["pregnancy", "breastfeeding"],
};
const LAB_NONE = /\bnone (?:known|reported|identified)\b|\bno (?:known )?(?:drug\/)?(?:laboratory|lab) test interactions?\b|\bnot known to (?:interfere|affect)\b/i;

export function cleanText(raw: string | undefined): string {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Split a section into numbered subsections ("7.2 CYP450 Interactions …"). */
export function splitSubsections(text: string): string[] {
  const parts = text.split(/(?=\b\d{1,2}\.\d{1,2}\s+[A-Z][a-z])/);
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.;!?])\s+(?=[A-Z(\[•])|\s+(?=•)|\s{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);
}

function windowAround(sentence: string, index: number, max = 600): string {
  if (sentence.length <= max) return sentence;
  const start = Math.max(0, index - Math.floor(max / 2));
  const end = Math.min(sentence.length, start + max);
  return `${start > 0 ? "…" : ""}${sentence.slice(start, end).trim()}${end < sentence.length ? "…" : ""}`;
}

/** PLR interaction tables flatten to "Clinical Impact: … Intervention: … Examples: …". */
function plrChunks(context: string, mentionAt: number): { impact: string | null; intervention: string | null } {
  const before = context.slice(0, mentionAt);
  const ci = before.lastIndexOf("Clinical Impact:");
  if (ci === -1 || mentionAt - ci > 2500) return { impact: null, intervention: null };
  const rest = context.slice(ci + "Clinical Impact:".length);
  const iv = rest.indexOf("Intervention:");
  const ex = rest.search(/Examples?:/);
  const impact = rest.slice(0, iv === -1 ? (ex === -1 ? 500 : ex) : iv).trim();
  let intervention: string | null = null;
  if (iv !== -1) {
    const after = rest.slice(iv + "Intervention:".length);
    const stop = after.search(/Examples?:|Clinical Impact:/);
    intervention = after.slice(0, stop === -1 ? 500 : stop).trim();
  }
  return { impact: impact || null, intervention: intervention || null };
}

function severityFor(section: string, sentence: string, isCondition = false): { severity: Severity; basis: string } {
  if (section === "contraindications") return { severity: "contraindicated", basis: "label_section:contraindications" };
  if (section === "drug_and_or_laboratory_test_interactions") return { severity: "minor", basis: "label_section:drug_and_or_laboratory_test_interactions" };
  // A condition subject is only contraindicated when the label says so; "do not use" in OTC text is not that.
  if (isCondition ? CONTRA_STRICT.test(sentence) : CONTRA_WORDS.test(sentence)) return { severity: "contraindicated", basis: `label_wording:contraindicated/do-not in ${section}` };
  if (section === "boxed_warning") return { severity: "major", basis: "label_section:boxed_warning" };
  if (MAJOR_WORDS.test(sentence)) return { severity: "major", basis: `label_wording:avoid/serious/not-recommended in ${section}` };
  return { severity: "moderate", basis: `label_section:${section} (default)` };
}

function trimText(s: string | null, max = 700): string | null {
  if (!s) return null;
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).trim()}…` : t;
}

function buildRecord(
  doc: LabelDoc,
  other: SubjectRef,
  section: string,
  context: string,
  sentences: string[],
  sIdx: number,
  matchIndexInSentence: number,
  matchType: "name" | "class",
  classKey: string | undefined,
): InteractionRecord | null {
  const self: SubjectRef = { type: "medicine_ingredient", key: doc.ingredientKey };
  const kind = kindFor(self.type, other.type);
  if (!kind) return null;
  const sentence = sentences[sIdx];
  const mentionAt = context.indexOf(sentence);
  const plr = plrChunks(context, mentionAt === -1 ? 0 : mentionAt + sentence.length);
  // PLR table rows put "Contraindicated"/"Avoid" in the Clinical Impact / Intervention cells.
  const { severity, basis } = severityFor(section, [sentence, plr.impact, plr.intervention].filter(Boolean).join(" "), other.type === "condition");
  // Only the sentence that names the pair (or its PLR table row) is used: neighbouring
  // sentences/rows often describe a different drug, especially in flattened tables.
  const mechanism = MECHANISM.test(sentence) ? sentence : null;
  let management = plr.intervention ?? (MANAGEMENT.test(sentence) ? sentence : null);
  const flags: string[] = [];
  if (management && containsDoseAdvice(management)) {
    management = null;
    flags.push("management_dose_text_removed");
  }
  if (matchType === "class" && classKey) flags.push(`class:${classKey}`);
  // Dose numbers / dose-change instructions are never shown (educational only).
  const redact = (t: string | null): string | null => {
    if (!t || !containsDoseAdvice(t)) return t;
    if (!flags.includes("dose_text_redacted")) flags.push("dose_text_redacted");
    return redactDoseText(t);
  };
  const excerpt = redact(windowAround(sentence, matchIndexInSentence)) as string;
  if (sentence.length > 500) flags.push("excerpt_is_a_window_of_a_long_label_run");
  return {
    id: recordId(kind, self, other),
    kind,
    a: self, // reordered canonically in extractFromLabel
    b: other,
    severity,
    severity_basis: basis,
    mechanism: trimText(redact(mechanism)),
    clinical_effect: trimText(redact(plr.impact ?? sentence)),
    management: trimText(management),
    source_excerpt: excerpt,
    citations: [{ ...doc.citation, section }],
    last_reviewed: null,
    review_status: "pending_review",
    reviewed_by: null,
    match_type: matchType,
    flags,
  };
}

/** Merge two candidates for the same pair: most severe wins; citations are unioned. */
export function mergeRecords(x: InteractionRecord, y: InteractionRecord): InteractionRecord {
  const primary = severityRank(y.severity) < severityRank(x.severity) || (y.severity === x.severity && y.match_type === "name" && x.match_type === "class") ? y : x;
  const secondary = primary === x ? y : x;
  const cites = [...primary.citations];
  for (const c of secondary.citations) {
    if (!cites.some((d) => d.url === c.url && d.section === c.section)) cites.push(c);
  }
  return {
    ...primary,
    mechanism: primary.mechanism ?? secondary.mechanism,
    management: primary.management ?? secondary.management,
    citations: cites,
    match_type: primary.match_type === "name" || secondary.match_type === "name" ? "name" : "class",
    flags: [...new Set([...(primary.flags || []), ...(secondary.flags || [])])],
  };
}

/**
 * A class phrase followed by an enumerated list of members ("(lovastatin or simvastatin)") names the
 * members it applies to. When the other subject is not one of them the class match is an over-reach
 * (e.g. atorvastatin/rosuvastatin pulled in by "statins that are extensively metabolized by CYP3A4").
 */
export function classPhraseEnumeratesOtherMembers(sentence: string, matcher: Matcher): boolean {
  if (matcher.matchType !== "class") return false;
  const names = (matcher.names || []).map((n) => n.toLowerCase());
  for (const m of sentence.match(/\b(?:e\.g\.,?|such as|including)?\s*\(([^)]{8,200})\)/gi) || []) {
    const inner = m.slice(m.indexOf("(") + 1, -1).toLowerCase();
    if (!/\b(?:or|and)\b|,/.test(inner)) continue;
    if (!/[a-z]{4,}/.test(inner)) continue;
    if (names.some((n) => n.length >= 4 && inner.includes(n))) continue;
    return true;
  }
  return false;
}

export function extractFromLabel(doc: LabelDoc, matchers: readonly Matcher[]): { records: InteractionRecord[]; excluded: ExcludedMention[] } {
  const out = new Map<string, InteractionRecord>();
  const excluded: ExcludedMention[] = [];
  const add = (r: InteractionRecord | null) => {
    if (!r) return;
    const prev = out.get(r.id);
    out.set(r.id, prev ? mergeRecords(prev, r) : r);
  };

  for (const [section, raw] of Object.entries(doc.sections)) {
    const text = cleanText(raw);
    if (!text) continue;

    if (section === "drug_and_or_laboratory_test_interactions") {
      const sentences = splitSentences(text.replace(/^[\d.\s]*drug\/?\s*laboratory test interactions?\s*/i, ""));
      if (sentences.length && (LAB_NONE.test(sentences[0]) || NEGATIVE.test(sentences[0]))) {
        excluded.push({ label: doc.ingredientKey, other: "lab_test:lab_test_interference", section, reason: "lab_section_none", sentence: windowAround(sentences[0], 0, 300) });
        continue;
      }
      if (sentences.length) add(buildRecord(doc, { type: "lab_test", key: "lab_test_interference" }, section, text, sentences, 0, 0, "name", undefined));
      continue;
    }

    const population: readonly string[] | null = section in POPULATION_SECTIONS ? POPULATION_SECTIONS[section] : null;
    for (const context of splitSubsections(text)) {
      const sentences = splitSentences(context);
      sentences.forEach((sentence, sIdx) => {
        // Sentences that list many drugs ("e.g. A, B, C…") are often about a third drug; flag for reviewers.
        const namedDrugs = matchers.filter((m) => m.matchType === "name" && m.subject.type === "medicine_ingredient" && m.subject.key !== doc.ingredientKey && (m.regex.lastIndex = 0, m.regex.test(sentence))).length;
        for (const m of matchers) {
          if (!m.sections.includes(section)) continue;
          if (m.subject.type === "medicine_ingredient" && m.subject.key === doc.ingredientKey) continue;
          if (population !== null && m.subject.type !== "condition") continue;
          if (population && !population.includes(m.subject.key)) continue;
          m.regex.lastIndex = 0;
          const hit = m.regex.exec(sentence);
          if (!hit) continue;
          const otherLabel = `${m.subject.type}:${m.subject.key}`;
          if (NEGATIVE.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "negative_statement", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          if (population !== null && !POPULATION_RESTRICTIVE.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "population_section_not_restrictive", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          const isDrugish = m.subject.type !== "condition";
          if (CROSS_REFERENCE.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "cross_reference_only", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          if (isDrugish && (PRETREATMENT.test(sentence) || COMBINATION_PRODUCT.test(sentence))) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "coadministration_recommended", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          // A condition named inside a co-administration sentence belongs to the other drug combination
          // ("do not co-administer aliskiren ... in patients with diabetes"), not to this medicine.
          if (!isDrugish && population === null && COADMIN_DRUG.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "contraindication_is_about_another_combination", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          // A conditional contraindication ("contraindicated in patients for whom a statin is contraindicated")
          // is inherited from another product, not a statement about this pair.
          if (/\bfor whom\b[^.]{0,200}\bcontraindicated\b/i.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "cross_reference_only", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          if (classPhraseEnumeratesOtherMembers(sentence, m)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "class_phrase_enumerates_other_members", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          // A label that names specific class members ("lovastatin or simvastatin") is not talking about the
          // other members of that class; a class match only stands when this subject is not outnumbered by names.
          if (m.matchType === "class" && namedDrugs >= 2) {
            const selfNames = (m.names || []).filter((n) => n.length >= 4);
            const selfNamed = selfNames.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(sentence));
            if (!selfNamed) {
              excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "class_phrase_enumerates_other_members", sentence: windowAround(sentence, hit.index, 300) });
              continue;
            }
          }
          if (!isDrugish && population === null && /^(warnings_and_cautions|warnings|precautions)$/.test(section) && !CONDITION_CAUTION.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "condition_without_caution_wording", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          if (isDrugish && HYPERSENSITIVITY.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "hypersensitivity_statement", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          if (isDrugish && /^(warnings_and_cautions|warnings|precautions)$/.test(section) && !COADMIN.test(sentence)) {
            excluded.push({ label: doc.ingredientKey, other: otherLabel, section, reason: "no_coadministration_context", sentence: windowAround(sentence, hit.index, 300) });
            continue;
          }
          const rec = buildRecord(doc, m.subject, section, context, sentences, sIdx, hit.index, m.matchType, m.classKey);
          if (rec && namedDrugs >= 3) rec.flags = [...(rec.flags || []), "sentence_lists_many_drugs"];
          if (rec && population) {
            rec.severity = CONTRA_WORDS.test(sentence) ? "contraindicated" : "major";
            rec.severity_basis = `label_section:${section} restrictive wording`;
          }
          add(rec);
        }
      });
    }
  }
  // Canonical a/b ordering to match the deterministic id.
  const records = [...out.values()].map((r) => {
    const self = r.a;
    const other = r.b;
    const sa = `${self.type}:${self.key}`;
    const sb = `${other.type}:${other.key}`;
    return sa <= sb ? { ...r, a: self, b: other } : { ...r, a: other, b: self };
  });
  return { records, excluded };
}

/** Build a case-insensitive matcher regex from synonym names (word-bounded). */
export function nameRegex(names: readonly string[]): RegExp {
  const esc = [...new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n.length >= 4))]
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[_\s]+/g, "[\\s_-]+"));
  if (!esc.length) return /(?!)/;
  // Never match a name inside a compound ("sacubitril/valsartan", "hydrochlorothiazide-").
  return new RegExp(`(?<![\\w/-])(?:${esc.join("|")})\\b`, "i");
}
