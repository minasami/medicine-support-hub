/** All data here is EXAMPLE DATA (fixtures). Not clinical information. */
import assert from "node:assert/strict";
import test from "node:test";
import { EXAMPLE_DATASET } from "./fixtures/example-data.ts";
import { buildPublished } from "./publish.ts";
import {
  CANDIDATE_HEADERS, INGREDIENT_HEADERS, candidateRows, ingredientRows, orderedSubjects, parseCandidateDecisions, parseCsv,
  parseReviewedIngredients, sheetSafe, shortSummary, toCsv,
} from "./review-sheet.ts";
import type { InteractionDataset } from "./types.ts";

function dataset(): InteractionDataset {
  const ds = structuredClone(EXAMPLE_DATASET);
  for (const r of ds.records) { r.review_status = "pending_review"; r.last_reviewed = null; r.reviewed_by = null; }
  ds.records[1].match_type = "class";
  ds.records[1].flags = ["class:example_class"];
  return ds;
}
const col = (name: (typeof CANDIDATE_HEADERS)[number]) => CANDIDATE_HEADERS.indexOf(name);

test("EXAMPLE DATA: one row per candidate, contraindicated first, medicine in Subject A", () => {
  const rows = candidateRows(dataset());
  assert.equal(rows.length, 6);
  assert.ok(rows.every((r) => r.length === CANDIDATE_HEADERS.length));
  assert.deepEqual(rows.map((r) => r[col("Severity (rule-based)")]), ["contraindicated", "contraindicated", "major", "moderate", "moderate", "minor"]);
  const food = rows.find((r) => r[col("ID")].startsWith("drug_food"))!;
  assert.equal(food[col("Subject A (medicine)")], "example statin");
  assert.equal(food[col("Subject B")], "example fruit");
  assert.equal(food[col("Type")], "Medicine + food or drink");
  const alcohol = rows.find((r) => r[col("ID")].startsWith("drug_alcohol"))!;
  assert.equal(alcohol[col("Subject B")], "Alcohol");
  assert.equal(alcohol[col("Via WHO-ATC class?")], "No");
  const cls = rows.find((r) => r[col("Via WHO-ATC class?")].startsWith("YES"))!;
  assert.match(cls[col("Via WHO-ATC class?")], /example class/);
  for (const r of rows) {
    assert.equal(r[col("Decision")], "");
    assert.match(r[col("Citation link")], /^https:\/\//);
  }
  const [a] = orderedSubjects(dataset().records[2]);
  assert.equal(a.type, "medicine_ingredient");
});

test("sheetSafe and shortSummary", () => {
  assert.equal(sheetSafe("=1+1"), " =1+1");
  assert.equal(sheetSafe("-cmd"), " -cmd");
  assert.equal(sheetSafe("Normal"), "Normal");
  assert.ok(shortSummary("word ".repeat(200)).length <= 381);
  assert.ok(shortSummary("word ".repeat(200)).endsWith("…"));
  assert.equal(shortSummary(null), "");
});

test("CSV round trip: quotes, commas, newlines, CRLF line ends, BOM, Arabic", () => {
  const rows = [["a", 'he said "hi", ok', "line1\nline2", ""], ["x", "", "tail", "é ع"]];
  const csv = toCsv(["h1", "h2", "h3", "h4"], rows);
  assert.ok(csv.includes("\r\n"));
  assert.deepEqual(parseCsv(`\uFEFF${csv}`), [["h1", "h2", "h3", "h4"], ...rows]);
  assert.deepEqual(parseCsv("a,b\nc,d"), [["a", "b"], ["c", "d"]]);
  assert.throws(() => parseCsv('a,"b'), /quoted field/);
});

function sheetWith(ds: InteractionDataset, fill: Record<string, Partial<Record<"Decision" | "Reviewer note" | "Edited severity" | "Edited summary", string>>>): string {
  const rows = candidateRows(ds).map((r) => {
    const f = fill[r[col("ID")]];
    if (!f) return r;
    const copy = [...r];
    for (const [k, v] of Object.entries(f)) copy[col(k as (typeof CANDIDATE_HEADERS)[number])] = v!;
    return copy;
  });
  return toCsv(CANDIDATE_HEADERS, rows);
}

test("EXAMPLE DATA: decisions import — Approve/Reject/Edit/blank, case-insensitive, notes kept", () => {
  const ds = dataset();
  const ids = ds.records.map((r) => r.id);
  const csv = sheetWith(ds, {
    [ids[0]]: { Decision: "approve", "Reviewer note": "ok, matches label" },
    [ids[1]]: { Decision: "REJECT" },
    [ids[2]]: { Decision: " Edit " },
    [ids[3]]: { Decision: "Approved", "Edited severity": "Major", "Edited summary": "EXAMPLE DATA edited text" },
  });
  const r = parseCandidateDecisions(csv, ds);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.tally, { approve: 2, reject: 1, edit: 1, blank: 2 });
  assert.equal(r.decisions[ids[0]].status, "approve");
  assert.equal(r.decisions[ids[3]].severity, "major");
  assert.equal(r.decisions[ids[3]].clinical_effect, "EXAMPLE DATA edited text");
  assert.equal(r.notes[ids[0]], "ok, matches label");
  assert.equal(r.decisions[ids[4]], undefined);
});

test("EXAMPLE DATA: unclear sheet input is an issue, never silently published", () => {
  const ds = dataset();
  const ids = ds.records.map((r) => r.id);
  const csvBase = sheetWith(ds, {
    [ids[0]]: { Decision: "yes" },
    [ids[1]]: { Decision: "Reject", "Edited summary": "x" },
    [ids[2]]: { Decision: "Approve", "Edited severity": "severe" },
    [ids[3]]: { "Edited summary": "orphan edit" },
  });
  const extra = [ids[4], "not-a-record"].map((id) => { const row = Array(CANDIDATE_HEADERS.length).fill(""); row[col("ID")] = id; row[col("Decision")] = "approve"; return row.map((c) => (c.includes(",") ? `"${c}"` : c)).join(","); });
  const csv = `${csvBase}${extra.join("\r\n")}\r\n`;
  const r = parseCandidateDecisions(csv, ds);
  const text = r.issues.join("\n");
  assert.match(text, /unknown Decision "yes"/);
  assert.match(text, /only used with Decision = Approve/);
  assert.match(text, /Edited severity must be one of/);
  assert.match(text, /Decision is blank/);
  assert.match(text, /duplicate row/);
  assert.match(text, /not-a-record: unknown record id/);
  assert.throws(() => parseCandidateDecisions("ID,Decision\r\n", ds), /missing column/);
});

test("EXAMPLE DATA: ingredients tab export and import", () => {
  const ds = dataset();
  const rows = ingredientRows([
    { key: "example_statin", rxnorm_name: "EXAMPLE statin", rxcui: "0", products: 5, label: { url: "https://example.org/label", effective_time: "20260101" } },
    { key: "example_anticoag", rxnorm_name: "EXAMPLE anticoag", rxcui: "1", products: 9, label: null },
  ], ds);
  assert.equal(rows[0][0], "example_anticoag");
  assert.ok(rows.every((r) => r.length === INGREDIENT_HEADERS.length));
  assert.equal(rows[1][6], "3"); // candidates involving example_statin
  assert.equal(rows[1][7], "1"); // via class
  rows[1][8] = "yes";
  rows[0][8] = "maybe";
  const parsed = parseReviewedIngredients(toCsv(INGREDIENT_HEADERS, rows), ds);
  assert.deepEqual([...parsed.reviewed], ["example_statin"]);
  assert.match(parsed.issues.join(), /must be "Yes" or blank/);
  rows[0][0] = "nope"; rows[0][8] = "Yes";
  assert.match(parseReviewedIngredients(toCsv(INGREDIENT_HEADERS, rows), ds).issues.join(), /unknown ingredient/);
});

test("EXAMPLE DATA: end to end — sheet CSV → decisions → published file with ONLY approved rows", () => {
  const ds = dataset();
  const ids = ds.records.map((r) => r.id);
  const csv = sheetWith(ds, {
    [ids[0]]: { Decision: "Approve" },
    [ids[1]]: { Decision: "Approve" }, // class match: skipped (not allowed)
    [ids[2]]: { Decision: "Reject" },
    [ids[3]]: { Decision: "Edit" },
    [ids[4]]: { Decision: "Approve", "Edited summary": "EXAMPLE DATA: this should not be combined." },
  });
  const imported = parseCandidateDecisions(csv, ds);
  assert.deepEqual(imported.issues, []);
  const out = buildPublished(ds, imported.decisions, { reviewedBy: "Example Reviewer", reviewDate: "2026-12-01", reviewedIngredients: new Set(["example_statin"]) });
  assert.deepEqual(out.problems, []);
  assert.deepEqual(out.published.records.map((r) => r.id).sort(), [ids[0], ids[4]].sort());
  assert.equal(out.stats.class_approved_skipped, 1);
  assert.ok(out.published.records.every((r) => r.review_status === "approved" && r.reviewed_by === "Example Reviewer"));
  assert.ok(out.published.disclaimer);
  assert.deepEqual(out.published.coverage.medicine_ingredient, []); // example_statin still has undecided candidates
});

test("hardening: strict CSV, shifted rows, duplicate headers, formula cells (EXAMPLE DATA)", () => {
  assert.throws(() => parseCsv('a,b"c,d'), /middle of an unquoted field/);
  assert.throws(() => parseCsv('"a"x,b'), /after a closing quote/);
  assert.deepEqual(parseCsv('"a",""\r\n"b",c'), [["a", ""], ["b", "c"]]);
  for (const v of ["=1+1", "+1", "-1", "@x", "\n=1+1", "  =1", "\t=1"]) {
    const safe = sheetSafe(v);
    assert.match(safe, /^ [=+\-@]/, JSON.stringify(v));
    assert.equal(sheetSafe(safe), safe, "idempotent");
  }
  assert.ok(toCsv(["h"], [["=SUM(A1)"]]).includes(" =SUM(A1)"));
  const ds = dataset();
  assert.throws(() => parseCandidateDecisions("ID,Decision,Decision,Reviewer note,Edited severity,Edited summary\r\n", ds), /duplicate column/);
  assert.throws(() => parseCandidateDecisions("ID,Decision,Reviewer note,Edited severity,Edited summary\r\nx,approve\r\n", ds), /shifted or truncated/);
  const blankId = parseCandidateDecisions("ID,Decision,Reviewer note,Edited severity,Edited summary\r\n,approve,,,\r\n", ds);
  assert.ok(blankId.issues.some((i) => /no ID/.test(i)));
  const dup = parseReviewedIngredients("Ingredient key,Reviewed? (Yes)\r\nexample_statin,Yes\r\nexample_statin,\r\n", ds);
  assert.ok(dup.issues.some((i) => /duplicate row/.test(i)));
});
