import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyClaims, claimRowId, prepareApproved } from "../mood-research/import-reviewed-claims.mjs";
import { FOOD_COLUMNS, MOOD_COLUMNS, buildReviewRows, csvToObjects, parseCsv, rowHash } from "../mood-research/review-sheet.mjs";

// EXAMPLE DATA ONLY: the fixture is not a real label and none of these rows is evidence.
const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(fs.readFileSync(path.join(here, "fixtures/mood-review-example-dryrun.json"), "utf8"));
const IMPORTER = path.join(here, "../mood-research/import-reviewed-claims.mjs");
const NOW = new Date("2026-02-03T04:05:06.000Z");
const REVIEWER = "reviewer_example_1";

const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
function toCsv(columns, rows) {
  return [columns.map(([l]) => q(l)).join(","), ...rows.map((r) => columns.map(([, k]) => q(r[k])).join(","))].join("\r\n");
}
const fresh = () => buildReviewRows(FIXTURE);
const prep = (rows, columns, edit) => {
  const copy = rows.map((r) => ({ ...r }));
  edit(copy);
  return prepareApproved(csvToObjects(toCsv(columns, copy)), { reviewerId: REVIEWER, now: NOW });
};

test("review rows: unreviewed, no frequency or decision pre-filled, hashes stable and unique", () => {
  const { mood, food } = fresh();
  assert.equal(mood.length, 4);
  assert.equal(food.length, 2);
  assert.deepEqual(mood.map((r) => r.id), ["M001", "M002", "M003", "M004"]);
  assert.deepEqual(food.map((r) => r.id), ["F01", "F02"]);
  for (const r of mood) {
    assert.equal(r.decision, "");
    assert.equal(r.frequency_band_reviewer, "", "the reviewer band cell never starts filled, even when the label stated one");
    assert.equal(r.reviewer_note, "");
  }
  assert.equal(new Set([...mood, ...food].map((r) => r.row_hash_do_not_edit)).size, 6);
  assert.deepEqual(fresh().mood.map((r) => r.row_hash_do_not_edit), mood.map((r) => r.row_hash_do_not_edit));
  assert.match(mood[2].auto_note, /Possible non-mood use of 'depression'/);
  assert.match(mood[0].proposed_evidence_level, /frequency not stated/);
  assert.match(mood[3].proposed_evidence_level, /label states "very_common"/);
  assert.match(food[0].auto_note, /drowsiness/);
  assert.equal(food[0].subject_type, "food", "grapefruit is a food even if an older dry-run file says food_ingredient");
  assert.equal(food[1].subject_type, "food_ingredient");
  assert.deepEqual(MOOD_COLUMNS.map(([l]) => l).slice(0, 8), ["ID", "Subject type", "Subject", "Mood effect", "Label excerpt", "Source", "Citation link", "Proposed evidence level"]);
  assert.ok(FOOD_COLUMNS.some(([l]) => l === "Decision") && MOOD_COLUMNS.some(([l]) => l === "Reviewer note"));
});

test("csv parser: quotes, commas, newlines in cells, CRLF, BOM, empty lines", () => {
  const rows = parseCsv('\uFEFFa,b\r\n"x, ""y""","line1\nline2"\r\n\r\n,\n');
  assert.deepEqual(rows, [["a", "b"], ['x, "y"', "line1\nline2"], ["", ""]]);
  assert.throws(() => parseCsv('a\n"unterminated'), /quoted/);
});

test("import: only Approve rows are prepared; Reject, Edit and blank are counted and skipped", () => {
  const { mood } = fresh();
  const r = prep(mood, MOOD_COLUMNS, (rows) => {
    rows[0].decision = "Approve";
    rows[1].decision = "reject";
    rows[2].decision = "Edit";
    rows[3].decision = " approve ";
  });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.counts, { total: 4, approve: 2, reject: 1, edit: 1, pending: 0, prepared: 2, invalid: 0 });
  assert.equal(r.rows.length, 2);
  const [a, b] = r.rows;
  assert.equal(a.doc.reviewed_by, REVIEWER);
  assert.equal(a.doc.reviewed_at, NOW.toISOString());
  assert.equal(a.doc.frequency_band, "not_stated", "no band unless the reviewer entered one");
  assert.equal(a.doc.interaction_with, null);
  assert.equal(a.doc.study_design, "label");
  assert.equal(a.doc.subject_key, "example_drug");
  assert.equal(a.doc.mood, "sleep_disruption");
  assert.equal(a.doc.title, "Example Drug Hydrochloride label — adverse reactions");
  assert.ok(!("effect_score" in a.doc), "a score is never set by the import");
  assert.equal(b.doc.frequency_band, "not_stated", "the label-stated band in the dry-run is not copied; only the reviewer's cell counts");
  assert.match(a.row_id, /^mc_[0-9a-f]{24}$/);
  assert.notEqual(a.row_id, b.row_id);
  assert.equal(a.row_id, claimRowId(a.doc));
});

test("import: blank decisions are pending, nothing is prepared", () => {
  const { mood, food } = fresh();
  const r = prepareApproved([...csvToObjects(toCsv(MOOD_COLUMNS, mood)), ...csvToObjects(toCsv(FOOD_COLUMNS, food))], { reviewerId: REVIEWER, now: NOW });
  assert.equal(r.counts.pending, 6);
  assert.equal(r.rows.length, 0);
});

test("import: the reviewer's frequency band is used, needs a note, and must be a real band", () => {
  const { mood } = fresh();
  const ok = prep(mood, MOOD_COLUMNS, (rows) => {
    rows[0].decision = "Approve";
    rows[0].frequency_band_reviewer = "Very common";
    rows[0].reviewer_note = "Table 3 of the label: 12%";
  });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rows[0].doc.frequency_band, "very_common");
  assert.equal(ok.rows[0].doc.notes, "Table 3 of the label: 12%");

  const noNote = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].frequency_band_reviewer = "common"; });
  assert.match(noNote.errors[0].error, /needs a reviewer note/);
  assert.equal(noNote.rows.length, 0);

  const bad = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].frequency_band_reviewer = "12%"; rows[0].reviewer_note = "x"; });
  assert.match(bad.errors[0].error, /not one of/);

  const notStated = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].frequency_band_reviewer = "not_stated"; });
  assert.deepEqual(notStated.errors, []);
});

test("import: a changed excerpt, link, subject, section or source type is refused", () => {
  const { mood } = fresh();
  for (const [field, value] of [
    ["label_excerpt", "EXAMPLE: something else entirely."],
    ["citation_link", "https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=11111111-1111-1111-1111-111111111111"],
    ["subject", "another_drug"],
    ["label_section_do_not_edit", "warnings"],
    ["source_type_do_not_edit", "fda_label"],
    ["mood_key_do_not_edit", "euphoria"],
    ["source", "Another drug label — boxed warning"],
  ]) {
    const r = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0][field] = value; });
    assert.equal(r.rows.length, 0, field);
    assert.match(r.errors[0].error, /row hash mismatch/, field);
  }
  // whitespace-only differences (a spreadsheet re-wrapping the text) are fine
  const ws = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].label_excerpt = `  ${rows[0].label_excerpt.replace(/ /g, "  ")} `; });
  assert.deepEqual(ws.errors, []);
});

test("import: the research rules still apply (source host, https, label sources only)", () => {
  const { mood } = fresh();
  const forged = (patch) => {
    const row = { ...mood[0], decision: "Approve", ...patch.row };
    row.row_hash_do_not_edit = rowHash("mood", { subject_type: row.subject_type, subject_key: row.subject, mood: row.mood_key_do_not_edit, source_type: row.source_type_do_not_edit, citation_url: row.citation_link, quote: row.label_excerpt, section: row.label_section_do_not_edit, title: row.source });
    return prepareApproved(csvToObjects(toCsv(MOOD_COLUMNS, [row])), { reviewerId: REVIEWER, now: NOW });
  };
  assert.match(forged({ row: { citation_link: "http://dailymed.nlm.nih.gov/x" } }).errors[0].error, /citation_not_https/);
  assert.match(forged({ row: { citation_link: "https://evil.example/x" } }).errors[0].error, /citation_host_mismatch/);
  assert.match(forged({ row: { source_type_do_not_edit: "fda_label" } }).errors[0].error, /citation_host_mismatch/);
  assert.match(forged({ row: { source_type_do_not_edit: "pubmed" } }).errors[0].error, /not a label source/);
  assert.match(forged({ row: { source_type_do_not_edit: "usda_fdc" } }).errors[0].error, /not a label source/);
  assert.match(forged({ row: { subject: "Bad Key!" } }).errors[0].error, /invalid subject key/);
  assert.match(forged({ row: { mood_key_do_not_edit: "happiness" } }).errors[0].error, /unknown mood/);
  assert.match(forged({ row: { source: "" } }).errors[0].error, /source\/title is empty/);
  assert.match(forged({ row: { label_excerpt: "x".repeat(1001) } }).errors[0].error, /quote is longer/);
});

test("import: food interaction rows need a reviewer-picked mood and keep interaction_with", () => {
  const { food } = fresh();
  const noMood = prep(food, FOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; });
  assert.match(noMood.errors[0].error, /pick the mood/);
  assert.equal(noMood.rows.length, 0);

  const ok = prep(food, FOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].mood_relevance_reviewer_picks_one = "sleep_disruption"; rows[1].decision = "Reject"; });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rows.length, 1);
  const d = ok.rows[0].doc;
  assert.equal(d.subject_type, "food");
  assert.equal(d.subject_key, "grapefruit");
  assert.equal(d.interaction_with, "example_drug");
  assert.equal(d.mood, "sleep_disruption");
  assert.equal(d.frequency_band, null);
  assert.equal(d.reviewed_by, REVIEWER);

  // the same excerpt approved for two moods gives two different row ids
  const a = claimRowId({ ...d, mood: "anxiety" });
  assert.notEqual(a, claimRowId(d));

  const wrongType = prep(food, FOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].mood_relevance_reviewer_picks_one = "anxiety"; rows[0].subject_type = "food_ingredient"; });
  assert.ok(wrongType.errors.length === 1 && wrongType.rows.length === 0);

  const selfRef = prep(food, FOOD_COLUMNS, (rows) => {
    rows[0].decision = "Approve"; rows[0].mood_relevance_reviewer_picks_one = "anxiety"; rows[0].interacts_with = "grapefruit";
    rows[0].row_hash_do_not_edit = rowHash("food", { subject_type: "food", subject_key: "grapefruit", interaction_with: "grapefruit", source_type: "dailymed", citation_url: rows[0].citation_link, quote: rows[0].label_excerpt, section: rows[0].label_section_do_not_edit, title: rows[0].source });
  });
  assert.match(selfRef.errors[0].error, /interaction with itself/);
});

test("import: unknown decisions, bad ids, duplicate ids and a missing reviewer id are errors", () => {
  const { mood } = fresh();
  assert.match(prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approved!"; }).errors[0].error, /unknown Decision/);
  assert.match(prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].id = "X1"; }).errors[0].error, /unrecognised id/);
  assert.match(prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[1] = { ...rows[0] }; }).errors[0].error, /duplicate id/);
  // a repeated id fails even when the earlier copy is a Reject
  assert.match(prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Reject"; rows[1] = { ...rows[0], decision: "Approve" }; }).errors[0].error, /duplicate id/);
  for (const bad of ["", undefined, "a b", "x".repeat(37), "../etc"]) {
    assert.throws(() => prepareApproved([], { reviewerId: bad }), /--reviewer-id/);
  }
});

test("apply: creates rows with read(any), skips existing ids, records failures; never touches rows it was not given", async () => {
  const { mood } = fresh();
  const { rows } = prep(mood, MOOD_COLUMNS, (r) => { r[0].decision = "Approve"; r[1].decision = "Approve"; r[3].decision = "Approve"; });
  assert.equal(rows.length, 3);
  const calls = [];
  const db = {
    async createDocument(dbId, table, id, data, perms) {
      calls.push({ dbId, table, id, data, perms });
      if (id === rows[1].row_id) throw Object.assign(new Error("Document with the requested ID already exists."), { code: 409 });
      if (id === rows[2].row_id) throw new Error("boom");
    },
  };
  const out = await applyClaims(db, rows, { readAny: 'read("any")' });
  assert.deepEqual(out, { created: 1, existed: 1, failed: [{ id: rows[2].id, error: "boom" }] });
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.dbId, "medicine_support_hub");
    assert.equal(c.table, "mood_research_claims");
    assert.deepEqual(c.perms, ['read("any")']);
  }
});

test("import: a CSV with missing or renamed columns is refused with a clear message", () => {
  assert.throws(() => prepareApproved(csvToObjects("ID,Decision\r\nM001,Approve"), { reviewerId: REVIEWER }), /missing column\(s\): subject_type/);
  const { mood } = fresh();
  const cols = MOOD_COLUMNS.filter(([, k]) => k !== "row_hash_do_not_edit");
  assert.throws(() => prepareApproved(csvToObjects(toCsv(cols, mood)), { reviewerId: REVIEWER }), /row_hash_do_not_edit/);
});

test("import: a column missing from ANY tab stops the run (food tab without Decision / reviewer note)", () => {
  const { mood, food } = fresh();
  const moodObjs = csvToObjects(toCsv(MOOD_COLUMNS, mood));
  const noDecision = FOOD_COLUMNS.filter(([, k]) => k !== "decision");
  assert.throws(() => prepareApproved([...moodObjs, ...csvToObjects(toCsv(noDecision, food))], { reviewerId: REVIEWER }), /missing column\(s\): decision/);
  const noNote = MOOD_COLUMNS.filter(([, k]) => k !== "reviewer_note");
  assert.throws(() => prepareApproved(csvToObjects(toCsv(noNote, mood)), { reviewerId: REVIEWER }), /reviewer_note/);
  const noBand = MOOD_COLUMNS.filter(([, k]) => k !== "frequency_band_reviewer");
  assert.throws(() => prepareApproved(csvToObjects(toCsv(noBand, mood)), { reviewerId: REVIEWER }), /frequency_band_reviewer/);
  const noPick = FOOD_COLUMNS.filter(([, k]) => k !== "mood_relevance_reviewer_picks_one");
  assert.throws(() => prepareApproved(csvToObjects(toCsv(noPick, food)), { reviewerId: REVIEWER }), /mood_relevance_reviewer_picks_one/);
});

test("import: two approved rows for the same claim (e.g. same excerpt in two sections) are an error, not a silent drop", () => {
  const { mood } = fresh();
  const dupSection = { ...mood[0], id: "M005", label_section_do_not_edit: "warnings" };
  dupSection.row_hash_do_not_edit = rowHash("mood", { subject_type: dupSection.subject_type, subject_key: dupSection.subject, mood: dupSection.mood_key_do_not_edit, source_type: dupSection.source_type_do_not_edit, citation_url: dupSection.citation_link, quote: dupSection.label_excerpt, section: "warnings", title: dupSection.source });
  const rows = [{ ...mood[0], decision: "Approve" }, { ...dupSection, decision: "Approve", frequency_band_reviewer: "common", reviewer_note: "Table 2" }];
  const r = prepareApproved(csvToObjects(toCsv(MOOD_COLUMNS, rows)), { reviewerId: REVIEWER, now: NOW });
  assert.equal(r.rows.length, 1);
  assert.match(r.errors[0].error, /same claim as M001/);
});

test("import: reviewer notes over 500 characters fail instead of being cut", () => {
  const { mood } = fresh();
  const r = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].reviewer_note = "n".repeat(501); });
  assert.match(r.errors[0].error, /reviewer note is longer than 500/);
  const ok = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].reviewer_note = "n".repeat(500); });
  assert.deepEqual(ok.errors, []);
});

test("import: stored quote is whitespace-normalised", () => {
  const { mood } = fresh();
  const r = prep(mood, MOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].label_excerpt = `${rows[0].label_excerpt.replace(" ", "\r\n  ")}  `; });
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows[0].doc.quote, mood[0].label_excerpt);
});

test("import: with --rows manifest, an Approve row must exist in the export with the same hash", () => {
  const { mood, food } = fresh();
  const manifest = new Map([...mood, ...food].map((r) => [r.id, r.row_hash_do_not_edit]));
  const rows = mood.map((r, i) => ({ ...r, decision: i === 0 ? "Approve" : "" }));
  const ok = prepareApproved(csvToObjects(toCsv(MOOD_COLUMNS, rows)), { reviewerId: REVIEWER, now: NOW, manifest });
  assert.deepEqual(ok.errors, []);
  // a row invented in the CSV (valid id, valid hash for its own content, but never exported)
  const forgedQuote = "EXAMPLE: invented sentence.";
  const f = { ...mood[0], id: "M900", decision: "Approve", label_excerpt: forgedQuote };
  f.row_hash_do_not_edit = rowHash("mood", { subject_type: f.subject_type, subject_key: f.subject, mood: f.mood_key_do_not_edit, source_type: f.source_type_do_not_edit, citation_url: f.citation_link, quote: forgedQuote, section: f.label_section_do_not_edit, title: f.source });
  assert.equal(prepareApproved(csvToObjects(toCsv(MOOD_COLUMNS, [f])), { reviewerId: REVIEWER, now: NOW }).errors.length, 0, "without a manifest the self-consistent hash passes");
  const forged = prepareApproved(csvToObjects(toCsv(MOOD_COLUMNS, [f])), { reviewerId: REVIEWER, now: NOW, manifest });
  assert.match(forged.errors[0].error, /not in the exported rows file/);
});

test("food rows: prototype-chain keys are not foods", () => {
  const { food } = fresh();
  const r = prep(food, FOOD_COLUMNS, (rows) => { rows[0].decision = "Approve"; rows[0].subject = "constructor"; rows[0].mood_relevance_reviewer_picks_one = "anxiety"; });
  assert.match(r.errors[0].error, /unknown food/);
});

test("csv: text after a closing quote, duplicate headers and over-wide rows are rejected", () => {
  assert.throws(() => parseCsv('a,b\n"foo"bar,x'), /right after a closing quote/);
  assert.throws(() => csvToObjects("ID,id\nM001,x"), /duplicate column/);
  assert.throws(() => csvToObjects("a,b\n1,2,3"), /more cells than the header/);
});

function cli(args, env = {}) {
  return spawnSync(process.execPath, ["--experimental-strip-types", IMPORTER, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
}

test("cli: dry-run by default writes only the local plan; any error exits 2 and writes nothing", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mood-import-"));
  const { mood, food } = fresh();
  mood[0].decision = "Approve";
  mood[1].decision = "Reject";
  food[0].decision = "Approve";
  food[0].mood_relevance_reviewer_picks_one = "sleep_disruption";
  const moodCsv = path.join(tmp, "mood.csv");
  const foodCsv = path.join(tmp, "food.csv");
  fs.writeFileSync(moodCsv, toCsv(MOOD_COLUMNS, mood));
  fs.writeFileSync(foodCsv, toCsv(FOOD_COLUMNS, food));
  const out = path.join(tmp, "plan.json");
  const ok = cli(["--csv", moodCsv, "--csv", foodCsv, "--reviewer-id", REVIEWER, "--out", out]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /"mode": "dry-run"/);
  assert.match(ok.stdout, /DRY RUN: nothing written to Appwrite/);
  const plan = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(plan.dry_run, true);
  assert.equal(plan.rows.length, 2);

  const rowsJson = path.join(tmp, "rows.json");
  fs.writeFileSync(rowsJson, JSON.stringify(fresh()));
  const withRows = cli(["--csv", moodCsv, "--csv", foodCsv, "--reviewer-id", REVIEWER, "--out", path.join(tmp, "plan-rows.json"), "--rows", rowsJson]);
  assert.equal(withRows.status, 0, withRows.stderr);

  // --rows with no value, with "=", or pointing at a non-manifest file is an error, never a silent skip
  const base = ["--csv", moodCsv, "--reviewer-id", REVIEWER, "--out", path.join(tmp, "plan-x.json")];
  assert.equal(cli([...base, "--rows"]).status, 1);
  assert.equal(cli([...base, `--rows=${rowsJson}`]).status, 1);
  const notManifest = path.join(tmp, "not-manifest.json");
  fs.writeFileSync(notManifest, JSON.stringify({ hello: 1 }));
  const nm = cli([...base, "--rows", notManifest]);
  assert.equal(nm.status, 1);
  assert.match(nm.stderr, /review-rows\.json/);

  // an --apply without --owner-approved is refused
  assert.equal(cli(["--csv", moodCsv, "--reviewer-id", REVIEWER, "--out", out, "--apply"]).status, 1);
  // --apply with approval but no API key stops before any network or SDK use
  const noKey = cli(["--csv", moodCsv, "--reviewer-id", REVIEWER, "--out", out, "--apply", "--owner-approved"]);
  assert.equal(noKey.status, 1);
  assert.match(noKey.stderr, /APPWRITE_API_KEY required/);
  const stale = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(stale.dry_run, true, "a refused --apply must not leave a non-dry-run plan behind");

  // a broken Approve row: exit 2, no plan file written
  mood[0].label_excerpt = "tampered";
  fs.writeFileSync(moodCsv, toCsv(MOOD_COLUMNS, mood));
  const out2 = path.join(tmp, "plan2.json");
  const bad = cli(["--csv", moodCsv, "--reviewer-id", REVIEWER, "--out", out2]);
  assert.equal(bad.status, 2);
  assert.match(bad.stdout, /row hash mismatch/);
  assert.ok(!fs.existsSync(out2));
  // no --reviewer-id
  assert.equal(cli(["--csv", moodCsv, "--out", out2]).status, 1);
  fs.rmSync(tmp, { recursive: true, force: true });
});
