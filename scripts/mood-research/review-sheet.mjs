/**
 * Mood research review sheet: shared helpers for (1) turning the label dry-run JSON into reviewer rows and
 * (2) reading the reviewer's exported decisions back. NEVER invents a frequency, score or review.
 *
 *  - Rows come from the unreviewed candidates in the dry-run JSON; the "Frequency band (reviewer)" cell starts
 *    EMPTY and only the reviewer can fill it from the label table.
 *  - Every row carries a content hash (row_hash). The importer recomputes it, so an Approve on a row whose
 *    excerpt, link or subject was altered after export is refused (use Reject/Edit, then re-export).
 *  - Pure functions only (no network, no Appwrite). The CLI is import-reviewed-claims.mjs.
 */
import { createHash } from "node:crypto";
import { FOOD_TERM_TYPES, MOOD_TERMS } from "./label-extract.mjs";

export const DECISIONS = ["Approve", "Reject", "Edit"];
export const MOOD_LABELS = { anxiety: "Anxiety", low_mood: "Low mood", irritability: "Irritability", sleep_disruption: "Sleep disruption", euphoria: "Euphoria" };
const SECTION_LABELS = {
  boxed_warning: "boxed warning",
  warnings_and_cautions: "warnings and cautions",
  warnings: "warnings",
  precautions: "precautions",
  adverse_reactions: "adverse reactions",
  drug_interactions: "drug interactions",
  information_for_patients: "information for patients",
  spl_medguide: "medication guide",
};
const SOURCE_LABELS = { dailymed: "DailyMed SPL", fda_label: "FDA label", ema_smpc: "EMA SmPC" };

/** Sheet header (what the reviewer sees) → machine key (normalized header). Order = column order. */
export const MOOD_COLUMNS = [
  ["ID", "id"],
  ["Subject type", "subject_type"],
  ["Subject", "subject"],
  ["Mood effect", "mood_effect"],
  ["Label excerpt", "label_excerpt"],
  ["Source", "source"],
  ["Citation link", "citation_link"],
  ["Proposed evidence level", "proposed_evidence_level"],
  ["Auto-note", "auto_note"],
  ["Frequency band (reviewer)", "frequency_band_reviewer"],
  ["Decision", "decision"],
  ["Reviewer note", "reviewer_note"],
  ["Mood key (do not edit)", "mood_key_do_not_edit"],
  ["Source type (do not edit)", "source_type_do_not_edit"],
  ["Label section (do not edit)", "label_section_do_not_edit"],
  ["Row hash (do not edit)", "row_hash_do_not_edit"],
];
export const FOOD_COLUMNS = [
  ["ID", "id"],
  ["Subject type", "subject_type"],
  ["Food / ingredient", "subject"],
  ["Interacts with (medicine)", "interacts_with"],
  ["Label excerpt", "label_excerpt"],
  ["Source", "source"],
  ["Citation link", "citation_link"],
  ["Proposed evidence level", "proposed_evidence_level"],
  ["Auto-note", "auto_note"],
  ["Mood relevance (reviewer picks one)", "mood_relevance_reviewer_picks_one"],
  ["Decision", "decision"],
  ["Reviewer note", "reviewer_note"],
  ["Source type (do not edit)", "source_type_do_not_edit"],
  ["Label section (do not edit)", "label_section_do_not_edit"],
  ["Row hash (do not edit)", "row_hash_do_not_edit"],
];

export const normHeader = (h) => String(h ?? "").replace(/^\uFEFF/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** Hash of the content a reviewer must not change. Mood is part of it for mood rows only (food rows get a reviewer-picked mood). */
const squash = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
export function rowHash(kind, f) {
  const parts = [kind, f.subject_type, f.subject_key, f.interaction_with ?? "", kind === "mood" ? f.mood : "", f.source_type, f.citation_url, squash(f.quote), f.section ?? "", squash(f.title)];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);
}

const FALSE_DEPRESSION = /\b(respiratory|bone marrow|marrow|cns|central nervous system|myocardial|cardiac|cardiovascular|immune|adrenal|hematopoietic)\s+depression\b/i;
const ALL_MOOD_TERMS = [...Object.values(MOOD_TERMS).flat(), "sleep", "sleepy", "drowsiness", "drowsy", "sedation", "sedative", "central nervous system", "CNS", "mood"];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Neutral hints for the reviewer; never a decision. */
export function autoNote(kind, c) {
  const notes = [];
  if (kind === "mood" && c.term === "depression" && FALSE_DEPRESSION.test(c.quote)) notes.push("Possible non-mood use of 'depression' (e.g. respiratory / bone-marrow / CNS depression). Check the sentence.");
  if (kind === "mood" && c.review_hint) notes.push(c.review_hint);
  if (kind === "food") {
    const hits = ALL_MOOD_TERMS.filter((t) => new RegExp(`\\b${esc(t)}\\b`, "i").test(c.quote));
    notes.push(hits.length ? `Mood/sleep-related words in excerpt: ${[...new Set(hits)].join(", ")}.` : "No mood or sleep words in the excerpt.");
  }
  return notes.join(" ");
}

function evidenceText(kind, c) {
  const src = SOURCE_LABELS[c.source_type] ?? c.source_type;
  const sec = SECTION_LABELS[c.section] ?? c.section ?? "label";
  if (kind === "food") return `Label statement about a food–drug interaction (${src}, ${sec}). Interaction claims are listed on the page but never scored. Whether it is relevant to mood is for the reviewer to decide.`;
  if (c.frequency_band && c.frequency_band !== "not_stated") return `Label mention (${src}, ${sec}); the label states "${c.frequency_band}"${c.frequency_basis ? ` (basis: "${c.frequency_basis}")` : ""}. Medium once approved (label only).`;
  return `Label mention (${src}, ${sec}); frequency not stated. Low (shown as text only, no number) once approved. Medium only if you read a frequency band from the label table and enter it.`;
}

/** The dry-run file may predate the food/food_ingredient split; the canonical type comes from FOOD_TERM_TYPES. */
const foodType = (c) => (Object.hasOwn(FOOD_TERM_TYPES, c.subject_key) ? FOOD_TERM_TYPES[c.subject_key] : c.subject_type);
const titleCase = (s) => String(s || "").toLowerCase().replace(/\b[a-z]/g, (m) => m.toUpperCase());

/** Dry-run JSON → { mood: rows[], food: rows[] }. Row objects are keyed by machine keys of MOOD_COLUMNS / FOOD_COLUMNS. */
export function buildReviewRows(dryrun) {
  const mood = [];
  const food = [];
  for (const ing of dryrun?.ingredients ?? []) {
    for (const c of ing.mood_candidates ?? []) {
      const n = mood.length + 1;
      mood.push({
        id: `M${String(n).padStart(3, "0")}`,
        subject_type: c.subject_type,
        subject: c.subject_key,
        mood_effect: `${MOOD_LABELS[c.mood] ?? c.mood} (label term: "${c.term}")`,
        label_excerpt: c.quote,
        source: c.title,
        citation_link: c.citation_url,
        proposed_evidence_level: evidenceText("mood", c),
        auto_note: autoNote("mood", c),
        frequency_band_reviewer: "",
        decision: "",
        reviewer_note: "",
        mood_key_do_not_edit: c.mood,
        source_type_do_not_edit: c.source_type,
        label_section_do_not_edit: c.section ?? "",
        row_hash_do_not_edit: rowHash("mood", c), // c.title is the claim title and is part of the hash
      });
    }
    for (const c of ing.food_interaction_candidates ?? []) {
      const n = food.length + 1;
      const source = `${titleCase(ing.generic_name || c.interaction_with)} label — ${SECTION_LABELS[c.section] ?? c.section ?? "label"}`;
      food.push({
        id: `F${String(n).padStart(2, "0")}`,
        subject_type: foodType(c),
        subject: c.subject_key,
        interacts_with: c.interaction_with,
        label_excerpt: c.quote,
        source,
        citation_link: c.citation_url,
        proposed_evidence_level: evidenceText("food", c),
        auto_note: autoNote("food", c),
        mood_relevance_reviewer_picks_one: "",
        decision: "",
        reviewer_note: "",
        source_type_do_not_edit: c.source_type,
        label_section_do_not_edit: c.section ?? "",
        row_hash_do_not_edit: rowHash("food", { ...c, subject_type: foodType(c), title: source }),
      });
    }
  }
  return { mood, food };
}

/** RFC 4180 CSV parser (quotes, doubled quotes, CRLF/LF, newlines inside quotes, BOM). Returns string[][]. */
export function parseCsv(text) {
  const s = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let inQ = false;
  let i = 0;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (!(row.length === 1 && row[0] === "")) rows.push(row); row = []; };
  while (i < s.length) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        inQ = false; i++;
        if (i < s.length && s[i] !== "," && s[i] !== "\r" && s[i] !== "\n") throw new Error("CSV has text right after a closing quote");
        continue;
      }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === "") { inQ = true; i++; continue; }
    if (ch === ",") { endCell(); i++; continue; }
    if (ch === "\r") { if (s[i + 1] === "\n") i++; endRow(); i++; continue; }
    if (ch === "\n") { endRow(); i++; continue; }
    cell += ch; i++;
  }
  if (inQ) throw new Error("CSV ended inside a quoted cell");
  if (cell !== "" || row.length) endRow();
  return rows;
}

/** Normalized sheet header → machine key, for both tabs (so renaming a label's punctuation cannot break the import). */
const KEY_BY_HEADER = new Map([...MOOD_COLUMNS, ...FOOD_COLUMNS].map(([label, key]) => [normHeader(label), key]));

/** CSV text → array of { <machine key>: value } objects. Unknown headers keep their normalized name. */
export function csvToObjects(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => KEY_BY_HEADER.get(normHeader(h)) ?? normHeader(h));
  const dup = header.find((h, k) => h && header.indexOf(h) !== k);
  if (dup) throw new Error(`CSV has a duplicate column "${dup}"`);
  return rows.slice(1).map((r, n) => {
    if (r.length > header.length) throw new Error(`CSV row ${n + 2} has more cells than the header`);
    return Object.fromEntries(header.map((h, k) => [h, (r[k] ?? "").trim()]));
  });
}
