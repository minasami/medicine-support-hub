#!/usr/bin/env node
/**
 * Build the published interactions file from the verified seed.
 *
 * For every pair in verified-seed.mjs this fetches the FDA label the row cites (openFDA, by SPL set
 * id), extracts the exact span the entry names, and refuses the pair unless that span is in the
 * label character for character and both medicines are named in the claim or its excerpt. Only pairs
 * that pass are written. Dry by default; --write writes the site file and the audit note.
 *
 *   node --experimental-strip-types scripts/interactions/build-verified-seed.mjs [--write] [--offline]
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPublished } from "../../apps/web/src/lib/interactions/publish.ts";
import { recordId } from "../../apps/web/src/lib/interactions/core.ts";
import { ingredientKey } from "../../apps/web/src/lib/interactions/keys.ts";
import { SEED, SOURCES, CHECKED_ON, REVIEWED_BY, EXCLUDED } from "./verified-seed.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = resolve(ROOT, "apps/web/public/data/interactions/interactions.v1.json");
const DOC = resolve(ROOT, "docs/interactions/verified-seed.md");
const CACHE = "/tmp/msh-interaction-labels";
const WRITE = process.argv.includes("--write");
const OFFLINE = process.argv.includes("--offline");
const SECTIONS = ["drug_interactions", "contraindications", "warnings_and_cautions", "warnings"];

const flat = (s) => String(s || "").replace(/\u2026/g, "...").replace(/\s+/g, " ").trim();
const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const withStop = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

async function label(setid) {
  mkdirSync(CACHE, { recursive: true });
  const file = resolve(CACHE, `${setid}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  if (OFFLINE) throw new Error(`--offline and no cached label for ${setid}`);
  const url = `https://api.fda.gov/drug/label.json?search=set_id:%22${encodeURIComponent(setid)}%22&limit=1`;
  const res = await fetch(url);
  const body = await res.json();
  if (body.error || !body.results?.[0]) throw new Error(`openFDA: ${body.error?.message || "no result"} for ${setid}`);
  writeFileSync(file, JSON.stringify(body));
  return body;
}

function labelText(doc) {
  return SECTIONS.map((k) => flat(Array.isArray(doc[k]) ? doc[k].join(" ") : doc[k] || "")).filter(Boolean).join(" ");
}

function span(text, start, end) {
  const hay = text.toLowerCase();
  const i = hay.indexOf(start.toLowerCase());
  if (i < 0) return null;
  const j = hay.indexOf(end.toLowerCase(), i);
  if (j < 0) return null;
  return text.slice(i, j + end.length);
}

const problems = [];
const records = [];
const audit = [];

for (const entry of SEED) {
  const tag = `${entry.a} + ${entry.b}`;
  let doc;
  try {
    doc = (await label(entry.label.setid)).results[0];
  } catch (err) {
    problems.push(`${tag}: ${err.message}`);
    continue;
  }
  const text = labelText(doc);
  const effective = String(doc.effective_time || "");
  if (entry.label.effective && effective !== entry.label.effective) {
    problems.push(`${tag}: label ${entry.label.setid} effective date is ${effective}, the seed says ${entry.label.effective}`);
    continue;
  }
  const labelName = (doc.openfda?.brand_name || doc.openfda?.generic_name || ["?"])[0];

  const claimSpan = span(text, entry.start, entry.end);
  if (!claimSpan) {
    problems.push(`${tag}: '${entry.start}' ... '${entry.end}' is not in label ${entry.label.setid}`);
    continue;
  }
  let clinicalEffect;
  let excerpt;
  let rowText = null;
  if (entry.mode === "row") {
    const rowHead = entry.rowHead || `${entry.rowSubject} ${entry.start}`;
    if (!text.toLowerCase().includes(rowHead.toLowerCase())) {
      problems.push(`${tag}: the label does not present '${rowHead}' as a row`);
      continue;
    }
    rowText = claimSpan;
    clinicalEffect = withStop(`${entry.rowSubject} — ${lowerFirst(claimSpan)}`);
    // The excerpt is the label's row text, verbatim; the row's subject is named in the claim above.
    excerpt = claimSpan;
  } else {
    const claimOnly = entry.ceEnd ? span(text, entry.start, entry.ceEnd) : claimSpan;
    if (!claimOnly) {
      problems.push(`${tag}: the claim's own span is not in the label`);
      continue;
    }
    clinicalEffect = withStop(cap(claimOnly));
    excerpt = entry.excerptStart ? span(text, entry.excerptStart, entry.excerptEnd || entry.end) : claimSpan;
    if (!excerpt) {
      problems.push(`${tag}: excerpt anchors are not in the label`);
      continue;
    }
    excerpt = withStop(excerpt);
  }
  if (!text.toLowerCase().includes(excerpt.replace(/\.$/, "").toLowerCase().slice(0, 120))) {
    problems.push(`${tag}: the excerpt is not verbatim in the label`);
    continue;
  }

  const aliases = entry.nameAliases || {};
  const named = (name) => {
    const forms = [name, ...(aliases[name] || [])].map((f) => f.toLowerCase());
    const haystack = `${clinicalEffect} ${excerpt}`.toLowerCase();
    return forms.some((f) => haystack.includes(f));
  };
  if (!named(entry.a) || !named(entry.b)) {
    problems.push(`${tag}: the claim and excerpt do not name both medicines`);
    continue;
  }

  const a = { type: "medicine_ingredient", key: ingredientKey(entry.a) };
  const b = { type: "medicine_ingredient", key: ingredientKey(entry.b) };
  if (!a.key || !b.key) {
    problems.push(`${tag}: ingredient key could not be built`);
    continue;
  }
  const id = recordId("drug_drug", a, b);
  records.push({
    id,
    kind: "drug_drug",
    a,
    b,
    severity: entry.severity,
    severity_basis: entry.severityBasis,
    mechanism: null,
    clinical_effect: clinicalEffect,
    management: null,
    source_excerpt: excerpt,
    citations: [
      {
        source: "dailymed",
        url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${entry.label.setid}`,
        title: `${labelName} — FDA label`,
        section: "drug_interactions",
        set_id: entry.label.setid,
        effective,
        license: "Public domain (FDA SPL via openFDA, CC0)",
      },
    ],
    last_reviewed: CHECKED_ON,
    review_status: "approved",
    reviewed_by: REVIEWED_BY,
    match_type: "name",
    verification: {
      method: entry.mode === "row" ? "label table row, row text verbatim" : "label sentence, verbatim",
      checked_on: CHECKED_ON,
      label_set_id: entry.label.setid,
      label_effective: effective,
      label_name: labelName,
      claim_text: clinicalEffect,
      row_text: rowText,
      excerpt,
    },
  });
  audit.push({ pair: tag, severity: entry.severity, setid: entry.label.setid, effective, labelName, clinicalEffect, excerpt });
}

if (problems.length) {
  console.error(`${problems.length} pair(s) failed verification — nothing written:\n` + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}

writeFileSync("/tmp/msh-seed-records.json", JSON.stringify(records, null, 1));

const candidatesFile = JSON.parse(readFileSync(resolve(ROOT, "artifacts/interactions/candidates-149.json"), "utf8"));
const candidates = candidatesFile.pairs.map((p) => {
  const a = ingredientKey(p.a);
  const b = ingredientKey(p.b);
  return a && b ? { a, b, severity_hint: p.severity_hint, review: "awaiting_pharmacist_review" } : null;
}).filter(Boolean);

const dataset = { schema_version: 1, generated_at: new Date().toISOString(), sources: SOURCES, coverage: { medicine_ingredient: [] }, records: [] };
const decisions = Object.fromEntries(records.map((r) => [r.id, { status: "approve" }]));
const result = buildPublished({ ...dataset, records }, decisions, {
  reviewedBy: REVIEWED_BY,
  reviewDate: CHECKED_ON,
  reviewedIngredients: new Set(),
  now: new Date(`${CHECKED_ON}T00:00:00Z`),
});
if (result.problems.length) {
  console.error(`publish validation failed:\n` + result.problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}

const published = {
  ...result.published,
  records: [],
  review_state: "awaiting_pharmacist_review",
  review_note:
    "No interaction is published yet. Every pair below is a candidate from the review sheet; a pharmacist has not verified any of them. The site and the API therefore answer 'under review' for a candidate pair and 'not covered' for anything else, and never that a combination is safe.",
  candidates,
  verified_but_unpublished: records.map((r) => ({ a: r.a.key, b: r.b.key, severity: r.severity, label_set_id: r.citations[0].set_id, checked_on: CHECKED_ON })),
  published_records: [],
  coverage_note:
    "No ingredient is marked fully reviewed yet, so the site and the API never answer 'no known interaction'. A pair that is not listed is reported as not covered.",
  verification: {
    checked_on: CHECKED_ON,
    method: "Each record's claim was extracted from the FDA label the record cites and compared with the label text character for character.",
    reviewed_by: REVIEWED_BY,
    pharmacist_review: "Not yet. These records are label-verified, not pharmacist-reviewed; the review sheet remains the gate for every other pair.",
    excluded: EXCLUDED,
  },
};

console.log(`verified ${records.length} pairs; ${result.stats.approved} approved, ${result.stats.undecided} undecided, ${result.stats.covered_ingredients} ingredients fully covered`);
for (const a of audit) console.log(`  [${a.severity}] ${a.pair}  (label ${a.effective})`);

if (WRITE) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(published, null, 1)}\n`);
  mkdirSync(dirname(DOC), { recursive: true });
  const lines = [
    "# Verified interaction seed — 20 December 2026",
    "",
    `Written by \`scripts/interactions/build-verified-seed.mjs\` from \`scripts/interactions/verified-seed.mjs\`. Every row below was checked against the FDA label it cites on ${CHECKED_ON}: the claim was extracted from that label's own text and compared character for character. Re-run the script to re-prove it.`,
    "",
    `These ${records.length} pairs passed the label check. **None of them is published.** The published file carries \`records: []\` and the review queue, and a pair moves into \`records\` only when a pharmacist's decision is recorded.`,
    "",
    "A character-for-character match proves the source sentence exists; it does not make it a clinical decision, and openFDA's own terms say its data must not be relied on for medical care.",
    "",
    "| Pair | Severity | Label set id | Label effective | Claim as published |",
    "| --- | --- | --- | --- | --- |",
    ...audit.map((a) => `| ${a.pair} | ${a.severity} | \`${a.setid}\` | ${a.effective} | ${a.clinicalEffect.replace(/\|/g, "\\|")} |`),
    "",
    "## Left out, and why",
    "",
    ...EXCLUDED.map((e) => `- **${e.a} + ${e.b}** — ${e.reason}`),
    "",
    "## What still needs the review to clear",
    "",
    "- The other rows in the \"openFDA feed 500\" tab have no decision. They are not published and never will be until a pharmacist marks them.",
    "- No ingredient is marked fully reviewed, so nothing anywhere answers \"no known interaction\". Marking an ingredient reviewed requires every candidate pair involving it to be decided, which is what `buildPublished` enforces.",
    "- The pharmacist's decision also overrides anything here: a rejected pair disappears from the file the next time it is rebuilt.",
    "",
  ];
  writeFileSync(DOC, lines.join("\n"));
  console.log(`wrote ${OUT}\nwrote ${DOC}`);
} else {
  console.log("dry run — nothing written (add --write)");
}
