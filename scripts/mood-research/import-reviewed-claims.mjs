#!/usr/bin/env node
/**
 * Prepare APPROVED mood research claims from the reviewer's exported decisions CSV.
 *
 *   node scripts/mood-research/import-reviewed-claims.mjs --csv mood.csv [--csv food.csv] --reviewer-id <appwrite user id> [--rows review-rows.json]
 *       DRY RUN (default): validates, prints a summary and writes the plan to --out. Touches no network and no Appwrite.
 *
 *   APPWRITE_API_KEY=... node scripts/mood-research/import-reviewed-claims.mjs --csv ... --reviewer-id ... --apply --owner-approved
 *       Writes the planned rows to mood_research_claims. Needs explicit owner approval; never run by CI or by agents.
 *
 * Rules (nothing here invents data):
 *  - ONLY rows whose Decision is "Approve" are prepared. Reject / Edit / blank are counted and skipped.
 *    (Edit = "needs a change": fix the row, set it to Approve, export again.)
 *  - Every Approve row must be exactly the exported candidate: its row hash must still match its subject,
 *    excerpt, source link, section and title. Altered rows are refused. With --rows <review-rows.json> (recommended)
 *    each Approve row must also exist in that export with the same hash, so a row cannot be invented in the CSV.
 *  - Mood rows: the frequency band comes ONLY from the reviewer's "Frequency band (reviewer)" cell (empty = not_stated);
 *    a stated band needs a reviewer note saying where in the label it was read. Scores are never set here.
 *  - Food–drug interaction rows: the reviewer must pick the mood the interaction is relevant to. The claim keeps
 *    interaction_with and is listed on the page, never scored as a base effect.
 *  - The reviewer id (reviewed_by) is required and comes from --reviewer-id, never from the CSV.
 *  - Each claim must pass the same claimProblem() check the service and UI use (allowed source, https link on the
 *    source's own host, reviewer set).
 *  - Any invalid Approve row makes the whole run exit 2 and nothing is written.
 *  - Row ids are deterministic (mc_<hash>), so re-running --apply skips rows that already exist (409).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FOOD_TERM_TYPES } from "./label-extract.mjs";
import { csvToObjects, rowHash } from "./review-sheet.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const core = await import(pathToFileURL(path.join(root, "functions/mood-indicator-service/src/mood-core.js")).href);
const { FREQUENCY_BANDS, MOODS, SUBJECT_KEY_PATTERN, SUBJECT_TYPES, claimProblem } = core;

const DB = "medicine_support_hub";
const TABLE = "mood_research_claims";
const REVIEWER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;
const LIMITS = { citation_url: 500, title: 300, quote: 1000, interaction_with: 64, subject_key: 64, subject_type: 20, notes: 500 };
const squash = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const COMMON_COLUMNS = ["id", "decision", "subject_type", "subject", "label_excerpt", "source", "citation_link", "source_type_do_not_edit", "label_section_do_not_edit", "row_hash_do_not_edit", "reviewer_note"];
const KIND_COLUMNS = { mood: ["mood_key_do_not_edit", "frequency_band_reviewer"], food: ["interacts_with", "mood_relevance_reviewer_picks_one"] };
const kindOfId = (id) => (/^M\d{3,5}$/.test(id) ? "mood" : /^F\d{2,5}$/.test(id) ? "food" : null);

const decisionOf = (v) => {
  const d = String(v ?? "").trim().toLowerCase();
  if (!d) return "pending";
  if (d === "approve" || d === "reject" || d === "edit") return d;
  return "unknown";
};

/**
 * Pure: decisions CSV rows → { rows, errors, counts }. `now` is injected for tests.
 * rows: claim documents (never containing scores); errors: [{ id, error }].
 */
export function prepareApproved(objects, { reviewerId, now = new Date(), manifest = null }) {
  const counts = { total: 0, approve: 0, reject: 0, edit: 0, pending: 0, prepared: 0, invalid: 0 };
  const errors = [];
  const rows = [];
  const seen = new Set();
  const rowIds = new Map();
  if (!REVIEWER_ID.test(String(reviewerId ?? ""))) throw new Error("--reviewer-id must be the reviewer's Appwrite user id (1–36 chars: letters, digits, . _ -)");
  // Every row is checked, so a column deleted or renamed in ANY exported tab stops the run instead of silently reading as blank.
  for (const o of objects) {
    const need = [...COMMON_COLUMNS, ...(KIND_COLUMNS[kindOfId(String(o.id ?? ""))] ?? [])];
    const missing = need.filter((k) => !(k in o));
    if (missing.length) throw new Error(`the CSV is missing column(s): ${missing.join(", ")}. Export the sheet tab again without deleting or renaming columns`);
  }
  const fail = (id, error) => { counts.invalid++; errors.push({ id, error }); };
  for (const o of objects) {
    counts.total++;
    const id = String(o.id ?? "");
    const d = decisionOf(o.decision);
    if (d === "unknown") { fail(id || "(no id)", `unknown Decision "${o.decision}" (use Approve, Reject or Edit)`); continue; }
    // Any repeated id fails, whatever its Decision, so two exports of one tab can't disagree silently.
    if (id && seen.has(id)) { fail(id, "duplicate id in the CSV"); continue; }
    if (id) seen.add(id);
    if (d !== "approve") { counts[d]++; continue; }
    counts.approve++;
    const kind = kindOfId(id);
    if (!kind) { fail(id || "(no id)", "unrecognised id (expected M### or F##)"); continue; }

    const subject_type = o.subject_type;
    const subject_key = o.subject;
    const source_type = o.source_type_do_not_edit;
    const section = o.label_section_do_not_edit;
    const quote = squash(o.label_excerpt);
    const title = squash(o.source);
    const citation_url = o.citation_link;
    const interaction_with = kind === "food" ? o.interacts_with : "";
    const mood = kind === "mood" ? o.mood_key_do_not_edit : o.mood_relevance_reviewer_picks_one;

    if (!SUBJECT_TYPES.includes(subject_type)) { fail(id, `subject_type "${subject_type}" not allowed`); continue; }
    if (!SUBJECT_KEY_PATTERN.test(String(subject_key))) { fail(id, "invalid subject key"); continue; }
    if (kind === "food" && subject_type === "medicine_ingredient") { fail(id, "food rows must have a food or food_ingredient subject"); continue; }
    if (kind === "food" && !(Object.hasOwn(FOOD_TERM_TYPES, subject_key) && FOOD_TERM_TYPES[subject_key] === subject_type)) { fail(id, `food subject "${subject_key}" must have subject_type ${Object.hasOwn(FOOD_TERM_TYPES, subject_key) ? FOOD_TERM_TYPES[subject_key] : "(unknown food)"}`); continue; }
    if (kind === "mood" && subject_type !== "medicine_ingredient") { fail(id, "mood rows must have a medicine_ingredient subject"); continue; }
    if (!quote) { fail(id, "label excerpt is empty"); continue; }

    const expected = rowHash(kind, { subject_type, subject_key, interaction_with, mood, source_type, citation_url, quote, section, title });
    // (food rows are hashed without a mood: the reviewer picks it)
    if (expected !== o.row_hash_do_not_edit) { fail(id, "row hash mismatch: the subject, excerpt, link or section was changed after export. Reject it or re-export; Approve is refused"); continue; }

    if (manifest) {
      const m = manifest.get(id);
      if (!m || m !== o.row_hash_do_not_edit) { fail(id, "this row is not in the exported rows file (--rows) or its hash differs; it did not come from this export"); continue; }
    }

    if (!MOODS.includes(mood)) { fail(id, kind === "food" ? "pick the mood this interaction is relevant to (Mood relevance column)" : `unknown mood "${mood}"`); continue; }
    if (kind === "food") {
      if (!interaction_with || !SUBJECT_KEY_PATTERN.test(interaction_with)) { fail(id, "invalid interacts-with medicine key"); continue; }
      if (interaction_with === subject_key) { fail(id, "interaction with itself"); continue; }
    }

    let frequency_band = null;
    if (kind === "mood") {
      const band = String(o.frequency_band_reviewer || "").trim().toLowerCase().replace(/\s+/g, "_") || "not_stated";
      if (!FREQUENCY_BANDS.includes(band)) { fail(id, `frequency band "${o.frequency_band_reviewer}" is not one of ${FREQUENCY_BANDS.join(", ")}`); continue; }
      if (band !== "not_stated" && !String(o.reviewer_note || "").trim()) { fail(id, "a stated frequency band needs a reviewer note saying where in the label you read it"); continue; }
      frequency_band = band;
    }

    const doc = {
      subject_type,
      subject_key,
      mood,
      source_type,
      citation_url,
      title,
      quote,
      frequency_band,
      study_design: "label",
      reviewed_by: reviewerId,
      reviewed_at: now.toISOString(),
      interaction_with: kind === "food" ? interaction_with : null,
      notes: String(o.reviewer_note || "").trim() || null,
    };
    if (!doc.title) { fail(id, "source/title is empty"); continue; }
    if (String(doc.notes ?? "").length > LIMITS.notes) { fail(id, `reviewer note is longer than ${LIMITS.notes} characters`); continue; }
    const tooLong = Object.entries(LIMITS).find(([k]) => String(doc[k] ?? "").length > LIMITS[k]);
    if (tooLong) { fail(id, `${tooLong[0]} is longer than ${tooLong[1]} characters`); continue; }
    if (!["dailymed", "fda_label", "ema_smpc"].includes(source_type)) { fail(id, `source_type "${source_type}" is not a label source`); continue; }
    const problem = claimProblem(doc);
    if (problem) { fail(id, `claim rejected by the research rules: ${problem}`); continue; }
    const row_id = claimRowId(doc);
    if (rowIds.has(row_id)) { fail(id, `same claim as ${rowIds.get(row_id)} (same subject, mood, source and excerpt). Reject one so a band or note is not silently dropped`); continue; }
    rowIds.set(row_id, id);
    rows.push({ id, row_id, doc });
    counts.prepared++;
  }
  return { rows, errors, counts };
}

/** Deterministic row id so a re-run cannot create duplicates. */
export function claimRowId(doc) {
  return "mc_" + rowHash("mood", { subject_type: doc.subject_type, subject_key: doc.subject_key, interaction_with: doc.interaction_with, mood: doc.mood, source_type: doc.source_type, citation_url: doc.citation_url, quote: doc.quote, section: "", title: "" }).slice(0, 24);
}

/** Write prepared rows. `db` needs createDocument(databaseId, collectionId, rowId, data, permissions). Skips existing ids (409). */
export async function applyClaims(db, rows, { readAny }) {
  const out = { created: 0, existed: 0, failed: [] };
  for (const r of rows) {
    try {
      await db.createDocument(DB, TABLE, r.row_id, r.doc, [readAny]);
      out.created++;
    } catch (e) {
      if (e?.code === 409 || /already exists/i.test(e?.message || "")) out.existed++;
      else out.failed.push({ id: r.id, error: String(e?.message || e).slice(0, 200) });
    }
  }
  return out;
}

function argv(name, all = false) {
  const vals = [];
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(`--${name}=`)) throw new Error(`use "--${name} <value>" (not "--${name}=value")`);
    if (a[i] === `--${name}`) {
      if (a[i + 1] === undefined || a[i + 1].startsWith("--")) throw new Error(`--${name} needs a value`);
      vals.push(a[i + 1]);
    }
  }
  return all ? vals : vals[0];
}

async function main() {
  const files = argv("csv", true).filter(Boolean);
  if (!files.length) throw new Error("--csv <decisions.csv> is required (repeat for the food tab)");
  const reviewerId = argv("reviewer-id");
  const apply = process.argv.includes("--apply") && process.argv.includes("--owner-approved");
  if (process.argv.includes("--apply") && !process.argv.includes("--owner-approved")) throw new Error("--apply also needs --owner-approved (explicit owner approval)");
  const objects = files.flatMap((f) => csvToObjects(fs.readFileSync(f, "utf8")));
  let manifest = null;
  const rowsFile = argv("rows");
  if (rowsFile) {
    const m = JSON.parse(fs.readFileSync(rowsFile, "utf8"));
    if (!Array.isArray(m?.mood) || !Array.isArray(m?.food)) throw new Error("--rows must be the review-rows.json written by mood:review:rows (needs mood and food arrays)");
    manifest = new Map([...m.mood, ...m.food].map((r) => [r.id, r.row_hash_do_not_edit]));
  }
  if (apply && !process.env.APPWRITE_API_KEY) throw new Error("APPWRITE_API_KEY required for --apply");
  const { rows, errors, counts } = prepareApproved(objects, { reviewerId, manifest });
  const out = argv("out") || path.join(root, "artifacts/mood-research/approved-claims-plan.json");
  console.log(JSON.stringify({ mode: apply ? "APPLY" : "dry-run", database: DB, table: TABLE, counts, errors }, null, 2));
  if (errors.length) { console.error(`\n${errors.length} row(s) need fixing in the sheet. Nothing was written.`); process.exit(2); }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ generated_at: new Date().toISOString(), dry_run: !apply, rows }, null, 2));
  console.log(`plan → ${out} (${rows.length} approved row(s))`);
  if (!apply) { console.log("DRY RUN: nothing written to Appwrite. Add --apply --owner-approved only after the owner approves."); return; }
  const KEY = process.env.APPWRITE_API_KEY;
  const { Client, Databases, Permission, Role } = await import("node-appwrite");
  const db = new Databases(new Client().setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1").setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0").setKey(KEY));
  const res = await applyClaims(db, rows, { readAny: Permission.read(Role.any()) });
  console.log(JSON.stringify(res, null, 2));
  if (res.failed.length) process.exit(3);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main().catch((e) => { console.error(e.message || e); process.exit(1); });
