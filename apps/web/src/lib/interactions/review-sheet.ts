/**
 * Review sheet for the pharmacist: export of the dry-run candidates to rows (one per candidate), and
 * import of the Google Sheet's CSV export back into publish decisions. Pure functions, no I/O.
 *
 * Decision values (case-insensitive):
 *   Approve  publish this record (optionally with "Edited severity" / "Edited summary")
 *   Reject   never publish
 *   Edit     "I want to change this, not finished" — NOT published; stays undecided for coverage.
 *            To approve with changes, fill the Edited columns and mark Approve.
 *   (blank)  undecided — not published.
 */
import { kindLabel } from "./labels.ts";
import { parseSeverity, SEVERITIES, type Decision } from "./publish.ts";
import { severityRank } from "./core.ts";
import { vocabEntry } from "./vocabulary.ts";
import type { InteractionDataset, InteractionRecord, SubjectRef } from "./types.ts";

export const CANDIDATE_HEADERS = [
  "ID", "Type", "Subject A (medicine)", "Subject B", "Severity (rule-based)", "Via WHO-ATC class?", "Clinical summary (from label)",
  "Why / mechanism (from label)", "Label excerpt (dose text removed)", "Decision", "Reviewer note", "Edited severity", "Edited summary",
  "Management (from label)", "Source", "Citation link", "Flags",
] as const;

export const INGREDIENT_HEADERS = [
  "Ingredient key", "RxNorm name", "RxCUI", "Egyptian products (count)", "FDA label (DailyMed)", "Label effective date",
  "Candidates", "Candidates via WHO-ATC class", "Reviewed? (Yes)", "Reviewer note",
] as const;

export type Row = string[];

const SUMMARY_MAX = 380;

/** Stop Google Sheets / Excel from evaluating label text that starts with = + - @ as a formula. */
export function sheetSafe(v: string): string {
  if (/^ [=+\-@]/.test(v)) return v; // already neutralised
  return /^[ \t\r\n]*[=+\-@]/.test(v) ? ` ${v.replace(/^[ \t\r\n]+/, "")}` : v;
}

export function subjectText(s: SubjectRef): string {
  if (s.type === "medicine_ingredient") return s.key.replace(/_/g, " ");
  return vocabEntry(s.type, s.key)?.en ?? s.key.replace(/_/g, " ");
}

/** Medicine first, so "Subject A" is always the medicine; for two medicines, alphabetical. */
export function orderedSubjects(r: InteractionRecord): [SubjectRef, SubjectRef] {
  const aMed = r.a.type === "medicine_ingredient";
  const bMed = r.b.type === "medicine_ingredient";
  if (aMed && !bMed) return [r.a, r.b];
  if (bMed && !aMed) return [r.b, r.a];
  return r.a.key <= r.b.key ? [r.a, r.b] : [r.b, r.a];
}

export function shortSummary(text: string | null | undefined, max = SUMMARY_MAX): string {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(" ");
  return `${cut.slice(0, at > max * 0.6 ? at : max).trim()}…`;
}

/** Most severe first, then by type, then id. */
export function sortCandidates(records: readonly InteractionRecord[]): InteractionRecord[] {
  return [...records].sort((x, y) => severityRank(x.severity) - severityRank(y.severity) || x.kind.localeCompare(y.kind) || x.id.localeCompare(y.id));
}

export function candidateRows(dataset: InteractionDataset): Row[] {
  return sortCandidates(dataset.records).map((r) => {
    const [a, b] = orderedSubjects(r);
    const cls = (r.flags || []).find((f) => f.startsWith("class:"));
    const otherFlags = (r.flags || []).filter((f) => !f.startsWith("class:"));
    return [
      r.id,
      kindLabel(r.kind),
      subjectText(a),
      subjectText(b),
      r.severity,
      r.match_type === "class" ? `YES — ${cls?.slice(6).replace(/_/g, " ") || "drug class"} (WHO ATC)` : "No",
      sheetSafe(r.clinical_effect || ""),
      sheetSafe(r.mechanism && r.mechanism !== r.clinical_effect ? r.mechanism : ""),
      sheetSafe(r.source_excerpt),
      "", "", "", "",
      sheetSafe(r.management && r.management !== r.clinical_effect ? r.management : ""),
      sheetSafe(r.citations.map((c) => `${c.title || c.source}${c.section ? ` [${c.section.replace(/_/g, " ")}]` : ""}${c.effective ? ` (label ${c.effective})` : ""}`).join("\n") + `\nSeverity basis: ${r.severity_basis.replace(/_/g, " ")}`),
      [...new Set(r.citations.map((c) => c.url))].join("\n"),
      otherFlags.join(", "),
    ];
  });
}

export interface IngredientInfo {
  key: string;
  rxnorm_name: string;
  rxcui: string;
  products: number;
  label?: { url: string; effective_time?: string } | null;
}

export function ingredientRows(ingredients: readonly IngredientInfo[], dataset: InteractionDataset): Row[] {
  const total = new Map<string, number>();
  const cls = new Map<string, number>();
  for (const r of dataset.records) {
    for (const s of r.a.key === r.b.key && r.a.type === r.b.type ? [r.a] : [r.a, r.b]) {
      if (s.type !== "medicine_ingredient") continue;
      total.set(s.key, (total.get(s.key) || 0) + 1);
      if (r.match_type === "class") cls.set(s.key, (cls.get(s.key) || 0) + 1);
    }
  }
  return [...ingredients].sort((x, y) => y.products - x.products || x.key.localeCompare(y.key)).map((i) => [
    i.key, i.rxnorm_name, i.rxcui, String(i.products), i.label?.url || "", i.label?.effective_time || "",
    String(total.get(i.key) || 0), String(cls.get(i.key) || 0), "", "",
  ]);
}

// --------------------------------------------------------------------------- CSV

export function toCsv(headers: readonly string[], rows: readonly Row[]): string {
  // every cell goes through sheetSafe (formula injection); cells with commas, quotes, newlines or edge spaces are quoted
  const esc = (raw: string) => {
    const v = sheetSafe(raw);
    return /[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  return [headers, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
}

/** RFC 4180 parser (quoted fields, embedded newlines, CRLF, BOM). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false; // just closed a quoted field: only , CR LF or end may follow
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; afterQuote = true; } }
      else field += c;
    } else if (afterQuote && c !== "," && c !== "\n" && c !== "\r") {
      throw new Error("CSV: unexpected character after a closing quote");
    } else if (c === '"') {
      if (field !== "") throw new Error("CSV: quote in the middle of an unquoted field");
      inQuotes = true;
    } else if (c === ",") { row.push(field); field = ""; afterQuote = false; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = ""; afterQuote = false;
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  if (inQuotes) throw new Error("CSV ends inside a quoted field");
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

function table(csv: string, headers: readonly string[], what: string): Record<string, string>[] {
  const rows = parseCsv(csv);
  if (!rows.length) throw new Error(`${what}: empty CSV`);
  const head = rows[0].map((h) => h.trim());
  const idx = new Map<string, number>();
  for (const h of headers) {
    if (head.filter((x) => x === h).length > 1) throw new Error(`${what}: duplicate column "${h}"`);
    const i = head.indexOf(h);
    if (i === -1) throw new Error(`${what}: missing column "${h}"`);
    idx.set(h, i);
  }
  rows.slice(1).forEach((r, n) => {
    if (r.length !== head.length) throw new Error(`${what}: row ${n + 2} has ${r.length} columns, expected ${head.length} (shifted or truncated row)`);
  });
  return rows.slice(1).map((r) => Object.fromEntries(headers.map((h) => [h, (r[idx.get(h)!] ?? "").trim()])));
}

// --------------------------------------------------------------------------- import

export interface ImportedDecisions {
  decisions: Record<string, Decision>;
  notes: Record<string, string>;
  issues: string[];
  tally: { approve: number; reject: number; edit: number; blank: number };
}

/** Parse the candidates tab exported as CSV. Anything unclear is an issue (the script then writes nothing). */
export function parseCandidateDecisions(csv: string, dataset: InteractionDataset): ImportedDecisions {
  const out: ImportedDecisions = { decisions: {}, notes: {}, issues: [], tally: { approve: 0, reject: 0, edit: 0, blank: 0 } };
  const known = new Set(dataset.records.map((r) => r.id));
  const seen = new Set<string>();
  const rows = table(csv, ["ID", "Decision", "Reviewer note", "Edited severity", "Edited summary"], "candidates");
  for (const row of rows) {
    const id = row["ID"];
    if (!id) {
      if (row["Decision"] || row["Edited severity"] || row["Edited summary"]) out.issues.push("a row has no ID but has review columns filled");
      continue;
    }
    if (!known.has(id)) { out.issues.push(`${id}: unknown record id`); continue; }
    if (seen.has(id)) { out.issues.push(`${id}: duplicate row`); continue; }
    seen.add(id);
    const raw = row["Decision"].toLowerCase();
    const editedSeverity = row["Edited severity"];
    const editedSummary = row["Edited summary"];
    if (row["Reviewer note"]) out.notes[id] = row["Reviewer note"];
    if (!raw) {
      out.tally.blank += 1;
      if (editedSeverity || editedSummary) out.issues.push(`${id}: edited columns filled but Decision is blank`);
      continue;
    }
    const status = raw === "approve" || raw === "approved" ? "approve" : raw === "reject" || raw === "rejected" ? "reject" : raw === "edit" ? "edit" : null;
    if (!status) { out.issues.push(`${id}: unknown Decision "${row["Decision"]}" (use Approve, Reject or Edit)`); continue; }
    out.tally[status] += 1;
    const d: Decision = { status };
    if (row["Reviewer note"]) d.note = row["Reviewer note"];
    if (status === "approve") {
      if (editedSeverity) {
        const sev = parseSeverity(editedSeverity);
        if (!sev) out.issues.push(`${id}: Edited severity must be one of ${SEVERITIES.join(", ")}`);
        else d.severity = sev;
      }
      if (editedSummary) d.clinical_effect = editedSummary;
    } else if (editedSeverity || editedSummary) {
      out.issues.push(`${id}: edited columns are only used with Decision = Approve`);
    }
    out.decisions[id] = d;
  }
  return out;
}

export function parseReviewedIngredients(csv: string, dataset: InteractionDataset): { reviewed: Set<string>; issues: string[] } {
  const issues: string[] = [];
  const reviewed = new Set<string>();
  const seen = new Set<string>();
  const valid = new Set(dataset.coverage?.medicine_ingredient || []);
  for (const row of table(csv, ["Ingredient key", "Reviewed? (Yes)"], "ingredients")) {
    const key = row["Ingredient key"];
    if (key && seen.has(key)) { issues.push(`${key}: duplicate row`); continue; }
    seen.add(key);
    const v = row["Reviewed? (Yes)"].toLowerCase();
    if (!v) continue;
    if (v !== "yes") { issues.push(`${row["Ingredient key"]}: "Reviewed?" must be "Yes" or blank`); continue; }
    if (!valid.has(row["Ingredient key"])) { issues.push(`${row["Ingredient key"]}: unknown ingredient`); continue; }
    reviewed.add(row["Ingredient key"]);
  }
  return { reviewed, issues };
}
