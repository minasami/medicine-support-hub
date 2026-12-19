#!/usr/bin/env node
/**
 * Interactions ingestion — DRY RUN ONLY. Never writes to Appwrite.
 *
 *   node --experimental-strip-types scripts/interactions/build-interactions-dryrun.mjs [--top 100] [--out artifacts/interactions/interactions-dryrun.json]
 *
 * 1. Reads the published static catalog snapshot (apps/web/public/data/catalog, no Appwrite reads)
 *    and ranks active ingredients by number of Egyptian products (brands -> scientific_name -> ingredient keys).
 * 2. Normalizes each ingredient with RxNorm (RxNav REST: rxcui + IN name) and gets ATC classes (RxClass).
 * 3. Fetches one current FDA label per ingredient from openFDA /drug/label (public domain / CC0),
 *    citing the DailyMed set id.
 * 4. Extracts interaction candidates with apps/web/src/lib/interactions/label-extract.ts:
 *    drug-drug (by name or label drug-class phrase), drug-food, drug-alcohol, drug-supplement,
 *    drug-condition (incl. pregnancy/lactation) and drug-lab.
 * 5. Writes a reviewable JSON. Every record is `pending_review`; nothing is published until a
 *    pharmacist approves records (see docs/interactions/README.md).
 *
 * Sources NOT used (license): DDInter (CC BY-NC-SA 4.0, non-commercial), DrugBank (commercial licence),
 * RxNav interaction API (retired 2024-01-02). NIH ODS fact sheets are public domain but their API is
 * behind a bot challenge from this network, so supplement coverage here comes from FDA label text only.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ingredientKey, ingredientKeysFromScientificName, INGREDIENT_SYNONYMS } from "../../apps/web/src/lib/interactions/keys.ts";
import { NON_DRUG_VOCAB, DRUG_CLASS_PHRASES } from "../../apps/web/src/lib/interactions/vocabulary.ts";
import { extractFromLabel, mergeRecords, nameRegex } from "../../apps/web/src/lib/interactions/label-extract.ts";
import { validateDataset } from "../../apps/web/src/lib/interactions/core.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const TOP = Number(arg("--top", "100"));
const OUT = resolve(ROOT, arg("--out", "artifacts/interactions/interactions-dryrun.json"));
const CACHE = resolve(ROOT, arg("--cache", "node_modules/.cache/msh-interactions"));
const NOW = new Date().toISOString();

const DDI_SECTIONS = ["contraindications", "boxed_warning", "drug_interactions", "warnings_and_cautions", "warnings", "precautions"];
const LABEL_SECTIONS = [...new Set([...DDI_SECTIONS, "pregnancy", "lactation", "nursing_mothers", "pregnancy_or_breast_feeding", "drug_and_or_laboratory_test_interactions"])];
// OTC Drug Facts sections -> closest PLR section (only used when no Rx label exists).
const OTC_MAP = { do_not_use: "contraindications", ask_doctor_or_pharmacist: "drug_interactions", ask_doctor: "warnings", pregnancy_or_breast_feeding: "pregnancy_or_breast_feeding" };

// Minerals, vitamins, fluids and excipient-like actives: matched through the supplement vocabulary instead.
const NOT_A_DRUG_SUBJECT = new Set([
  "iron", "calcium", "potassium", "magnesium", "zinc", "sodium", "sodium_chloride", "chloride", "glucose", "dextrose", "water",
  "vitamin_c", "ascorbic_acid", "vitamin_e", "vitamin_a", "vitamin_b", "folic_acid", "cholecalciferol", "cyanocobalamin",
  "povidone-_iodine", "povidone_iodine", "sun_protection_formula", "panthenol", "dexpanthenol", "hyaluronic_acid", "collagen",
  "glycerin", "glycerol", "menthol", "camphor", "lactulose", "simethicone", "omega", "fish_oil", "zinc_oxide", "titanium_dioxide",
  "urea", "salicylic_acid", "allantoin", "aloe_vera", "biotin", "selenium", "coenzyme_q", "l-carnitine", "lecithin",
  "vit_c", "vit_d", "vit_e", "vit_b", "vit_a", "copper", "manganese", "boron", "chromium", "citric_acid", "sorbitol", "propylene_glycol",
  "dimethicone", "triclosan", "tea_tree_oil", "peppermint_oil", "camphor_oil", "methyl_salicylate", "rutin", "fluoride", "nicotinamide",
  "niacin", "eucalyptus_oil", "clove_oil", "thymol", "sucralose", "honey", "propolis", "royal_jelly",
]);
// ATC groups that are nutrition, antiseptics/emollients, topical rubs, IUDs or dental fluoride, not systemic medicines.
const NOT_A_DRUG_ATC = ["A11", "A12", "A13", "D02", "D08", "D11", "G02B", "M02", "A01AA", "V06", "V07"];

const SOURCES = [
  { id: "openfda_label", name: "openFDA Drug Label API (FDA SPL)", url: "https://open.fda.gov/apis/drug/label/", license: "CC0 1.0 / public domain (US Government work); openFDA terms https://open.fda.gov/terms/", commercial_use: "allowed", used: true },
  { id: "dailymed", name: "DailyMed (NLM) label pages — citation links", url: "https://dailymed.nlm.nih.gov/", license: "Public domain label content (FDA SPL); NLM terms https://www.nlm.nih.gov/web_policies.html", commercial_use: "allowed", used: true },
  { id: "rxnorm", name: "RxNorm via RxNav REST API (normalization only)", url: "https://lhncbc.nlm.nih.gov/RxNav/APIs/RxNormAPIs.html", license: "RxNorm SAB=RXNORM content is free of UMLS licence restrictions; RxNav terms of service https://lhncbc.nlm.nih.gov/RxNav/TermsofService.html", commercial_use: "allowed", used: true },
  { id: "rxclass_atc", name: "RxClass ATC classes via RxNav (class-phrase matching only)", url: "https://lhncbc.nlm.nih.gov/RxNav/APIs/RxClassAPIs.html", license: "WHO ATC codes via RxClass; ATC structure may be used for non-commercial and commercial reference with attribution to WHOCC — confirm before publishing class labels", commercial_use: "unknown", used: true, note: "Only ATC codes are used internally to expand label class phrases (e.g. 'NSAIDs'); no ATC text is published." },
  { id: "nih_ods", name: "NIH Office of Dietary Supplements fact sheets", url: "https://ods.od.nih.gov/", license: "Public domain (US Government work) unless marked", commercial_use: "allowed", used: false, note: "API returned a bot challenge from the build network; not ingested in this run." },
  { id: "pubmed_cochrane", name: "PubMed / Cochrane", url: "https://pubmed.ncbi.nlm.nih.gov/", license: "Citations/abstract links only; abstracts are publisher-copyrighted — link, do not copy", commercial_use: "allowed", used: false, note: "Reserved for pharmacist-added citations during review." },
  { id: "ddinter", name: "DDInter 2.0", url: "https://ddinter2.scbdd.com/terms/", license: "CC BY-NC-SA 4.0", commercial_use: "not_allowed", used: false, note: "Excluded: non-commercial licence." },
  { id: "drugbank", name: "DrugBank", url: "https://go.drugbank.com/legal/terms_of_use", license: "Commercial licence required", commercial_use: "not_allowed", used: false, note: "Excluded." },
  { id: "rxnav_interactions", name: "RxNav Drug Interaction API", url: "https://lhncbc.nlm.nih.gov/RxNav/information/FAQs.html", license: "n/a", commercial_use: "unknown", used: false, note: "Retired by NLM on 2024-01-02." },
];

mkdirSync(CACHE, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;
async function getJson(url, { minGapMs = 150 } = {}) {
  const file = join(CACHE, createHash("sha1").update(url).digest("hex") + ".json");
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastCall + minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch(url, { headers: { "user-agent": "medicine-support-hub-interactions-dryrun/1.0" } });
    if (res.status === 404) { writeFileSync(file, "null"); return null; }
    if (res.status === 429 || res.status >= 500) { await sleep(1500 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    const body = await res.json();
    writeFileSync(file, JSON.stringify(body));
    return body;
  }
  throw new Error(`retries exhausted ${url}`);
}

// ---------------------------------------------------------------- 1. catalog
function loadCatalogRows() {
  const dir = join(ROOT, "apps/web/public/data/catalog");
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const rows = [];
  for (const p of manifest.snapshot.parts) rows.push(...JSON.parse(readFileSync(join(dir, p.url), "utf8")).medicines);
  return { rows, version: manifest.version, dataAsOf: manifest.dataAsOf };
}

function rankIngredients(rows) {
  const stats = new Map();
  for (const r of rows) {
    if (r.product_type === "cosmetic" || r.product_type === "fragrance") continue;
    for (const key of ingredientKeysFromScientificName(r.scientific_name)) {
      if (NOT_A_DRUG_SUBJECT.has(key)) continue;
      const s = stats.get(key) ?? { key, products: 0, raw: new Map(), brands: [] };
      s.products += 1;
      const raw = String(r.scientific_name).split(/\s*(?:\+|\/|,|&|\band\b)\s*/i).find((p) => ingredientKeysFromScientificName(p)[0] === key) || key;
      s.raw.set(raw.trim(), (s.raw.get(raw.trim()) || 0) + 1);
      if (s.brands.length < 5 && r.name_en) s.brands.push({ canonical_id: r.canonical_id, name_en: r.name_en, name_ar: r.name_ar || null });
      stats.set(key, s);
    }
  }
  return [...stats.values()].sort((a, b) => b.products - a.products || a.key.localeCompare(b.key));
}

// ---------------------------------------------------------------- 2. RxNorm
const RXNAV = "https://rxnav.nlm.nih.gov/REST";
async function normalize(cand) {
  const tryNames = [cand.key.replace(/_/g, " "), ...[...cand.raw.keys()].slice(0, 2)];
  for (const n of [...new Set(tryNames)]) {
    const j = await getJson(`${RXNAV}/rxcui.json?name=${encodeURIComponent(n)}&search=2`, { minGapMs: 80 });
    const id = j?.idGroup?.rxnormId?.[0];
    if (!id) continue;
    const props = (await getJson(`${RXNAV}/rxcui/${id}/properties.json`, { minGapMs: 80 }))?.properties;
    if (!props) continue;
    if (props.tty === "IN") return { rxcui: id, name: props.name.toLowerCase(), tty: "IN" };
    if (props.tty === "PIN" || props.tty === "MIN" || props.tty === "BN") {
      const rel = await getJson(`${RXNAV}/rxcui/${id}/related.json?tty=IN`, { minGapMs: 80 });
      const ins = rel?.relatedGroup?.conceptGroup?.flatMap((g) => g.conceptProperties || []) || [];
      if (ins.length === 1) return { rxcui: ins[0].rxcui, name: ins[0].name.toLowerCase(), tty: "IN", via: props.tty };
    }
  }
  return null;
}
async function atcClasses(rxcui) {
  const j = await getJson(`${RXNAV}/rxclass/class/byRxcui.json?rxcui=${rxcui}&relaSource=ATC`, { minGapMs: 80 });
  // Only classes of the ingredient itself — RxClass also lists classes of combination products
  // (e.g. acetaminophen/tramadol -> N02AJ opioids), which must not make paracetamol an "opioid".
  return [...new Set((j?.rxclassDrugInfoList?.rxclassDrugInfo || []).filter((d) => d.minConcept?.rxcui === String(rxcui)).map((d) => d.rxclassMinConceptItem?.classId).filter(Boolean))].sort();
}

// ---------------------------------------------------------------- 3. openFDA label
async function fetchLabel(usName, catalogKey) {
  // Search tokenized generic names, then keep single-ingredient labels whose generic name normalizes
  // (salts stripped) to this ingredient — "ATORVASTATIN CALCIUM" -> atorvastatin.
  const wanted = new Set([catalogKey, ingredientKey(usName)]);
  const base = `openfda.generic_name:"${usName}"`;
  const pick = (results) => results.filter((r) => r.set_id && (r.openfda?.generic_name || []).length === 1 && wanted.has(ingredientKey(r.openfda.generic_name[0])));
  // Prescription labels first (they carry PLR interaction sections); OTC Drug Facts only as fallback.
  const rxQ = encodeURIComponent(`${base} AND openfda.product_type:"HUMAN PRESCRIPTION DRUG"`);
  let results = pick((await getJson(`https://api.fda.gov/drug/label.json?search=${rxQ}&limit=50`, { minGapMs: 300 }))?.results || []);
  if (!results.length) results = pick((await getJson(`https://api.fda.gov/drug/label.json?search=${encodeURIComponent(base)}&limit=50`, { minGapMs: 300 }))?.results || []);
  const score = (r) => {
    const rx = (r.openfda?.product_type || []).includes("HUMAN PRESCRIPTION DRUG") ? 1000 : 0;
    const secs = LABEL_SECTIONS.filter((s) => r[s]?.length).length * 10;
    return rx + secs;
  };
  const best = results.sort((a, b) => score(b) - score(a) || String(b.effective_time).localeCompare(String(a.effective_time)))[0];
  if (!best) return null;
  const isRx = (best.openfda?.product_type || []).includes("HUMAN PRESCRIPTION DRUG");
  const sections = {};
  for (const s of LABEL_SECTIONS) if (best[s]?.length) sections[s] = best[s].join(" ");
  if (!isRx) for (const [otc, plr] of Object.entries(OTC_MAP)) if (best[otc]?.length) sections[plr] = [sections[plr], best[otc].join(" ")].filter(Boolean).join(" ");
  return {
    set_id: best.set_id,
    effective_time: best.effective_time,
    product_type: isRx ? "rx" : "otc",
    brand: best.openfda?.brand_name?.[0] || null,
    generic: best.openfda?.generic_name?.[0] || usName,
    sections,
  };
}

// ---------------------------------------------------------------- main
async function main() {
  const { rows, version, dataAsOf } = loadCatalogRows();
  const ranked = rankIngredients(rows);
  console.error(`catalog ${version} rows=${rows.length} ingredient candidates=${ranked.length}`);

  const ingredients = [];
  const unresolved = [];
  for (const cand of ranked) {
    if (ingredients.length >= TOP) break;
    const rx = await normalize(cand);
    if (!rx) { unresolved.push({ key: cand.key, products: cand.products, reason: "no RxNorm IN match" }); continue; }
    if (ingredients.some((i) => i.rxcui === rx.rxcui)) { // two catalog spellings, one RxNorm ingredient
      const prev = ingredients.find((i) => i.rxcui === rx.rxcui);
      prev.aliases.push(cand.key);
      prev.products += cand.products;
      continue;
    }
    const atc = await atcClasses(rx.rxcui);
    if (!atc.length || atc.every((c) => NOT_A_DRUG_ATC.some((p) => c.startsWith(p)))) {
      unresolved.push({ key: cand.key, products: cand.products, rxcui: rx.rxcui, reason: atc.length ? `non-medicine ATC ${atc.join(",")}` : "no ATC class" });
      continue;
    }
    const label = await fetchLabel(rx.name, cand.key);
    if (!label) { unresolved.push({ key: cand.key, products: cand.products, rxcui: rx.rxcui, reason: "no FDA label in openFDA" }); continue; }
    const ing = { key: cand.key, aliases: [], products: cand.products, rxcui: rx.rxcui, rxnorm_name: rx.name, raw_spellings: [...cand.raw.keys()].slice(0, 5), sample_brands: cand.brands, label };
    ing.atc = atc;
    ingredients.push(ing);
    console.error(`${ing.key.padEnd(28)} rxcui=${ing.rxcui} label=${label.product_type}:${label.set_id}`);
  }

  // Matchers: other ingredients by name, ingredients via label class phrases, non-drug vocabulary.
  const matchers = [];
  const namesByIngredient = new Map();
  for (const ing of ingredients) {
    const syn = Object.entries(INGREDIENT_SYNONYMS).filter(([, v]) => v === ing.key).map(([k]) => k);
    const names = [ing.key, ing.rxnorm_name, ...ing.aliases, ...syn].map((n) => n.replace(/_/g, " "));
    namesByIngredient.set(ing.key, names);
    matchers.push({ subject: { type: "medicine_ingredient", key: ing.key }, regex: nameRegex(names), matchType: "name", sections: DDI_SECTIONS, names });
  }
  for (const cls of DRUG_CLASS_PHRASES) {
    const regex = new RegExp(cls.patterns.join("|"), "i");
    for (const ing of ingredients) {
      if (!ing.atc.some((code) => cls.atc.some((p) => code.startsWith(p)))) continue;
      matchers.push({ subject: { type: "medicine_ingredient", key: ing.key }, regex, matchType: "class", classKey: cls.key, sections: DDI_SECTIONS, names: namesByIngredient.get(ing.key) || [] });
    }
  }
  for (const v of NON_DRUG_VOCAB) {
    if (!v.patterns.length) continue;
    matchers.push({ subject: { type: v.type, key: v.key }, regex: new RegExp(v.patterns.join("|"), "i"), matchType: "name", sections: v.sections || DDI_SECTIONS });
  }

  const byId = new Map();
  const excluded = [];
  const covered = [];
  for (const ing of ingredients) {
    if (!ing.label) continue;
    covered.push(ing.key);
    const doc = {
      ingredientKey: ing.key,
      sections: ing.label.sections,
      citation: {
        source: "fda_label",
        url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${ing.label.set_id}`,
        title: `${ing.label.brand || ing.label.generic} (${ing.rxnorm_name}) — FDA label`,
        set_id: ing.label.set_id,
        effective: ing.label.effective_time,
        license: "Public domain (FDA SPL via openFDA, CC0)",
      },
    };
    // A class phrase in a label usually refers to the label's own class ("other ARBs", "NSAIDs including X"),
    // so class matchers for classes the label drug belongs to are skipped for that label.
    const ownClasses = new Set(DRUG_CLASS_PHRASES.filter((c) => ing.atc.some((code) => c.atc.some((p) => code.startsWith(p)))).map((c) => c.key));
    const docMatchers = matchers.filter((m) => !(m.matchType === "class" && ownClasses.has(m.classKey)));
    const { records, excluded: ex } = extractFromLabel(doc, docMatchers);
    excluded.push(...ex);
    for (const r of records) byId.set(r.id, byId.has(r.id) ? mergeRecords(byId.get(r.id), r) : r);
  }

  const records = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const dataset = { schema_version: 1, generated_at: NOW, sources: SOURCES, coverage: { medicine_ingredient: covered.sort() }, records };
  const issues = validateDataset(dataset);
  const count = (f) => records.reduce((m, r) => ((m[f(r)] = (m[f(r)] || 0) + 1), m), {});
  const report = {
    mode: "dry_run",
    note: "Reviewable candidates only. Not written to Appwrite. Not shown to users until a pharmacist approves records.",
    catalog: { version, dataAsOf, rows: rows.length },
    stats: {
      ingredients: ingredients.length,
      with_label: covered.length,
      records: records.length,
      by_kind: count((r) => r.kind),
      by_severity: count((r) => r.severity),
      by_match_type: count((r) => r.match_type),
      excluded_mentions: excluded.length,
      excluded_by_reason: excluded.reduce((m, e) => ((m[e.reason] = (m[e.reason] || 0) + 1), m), {}),
      validation_issues: issues.length,
    },
    validation_issues: issues.slice(0, 200),
    ingredient_map: ingredients.map(({ label, ...i }) => ({ ...i, label: label ? { set_id: label.set_id, effective_time: label.effective_time, product_type: label.product_type, brand: label.brand, url: `https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=${label.set_id}`, sections: Object.keys(label.sections) } : null })),
    unresolved_candidates: unresolved,
    excluded_mentions_sample: excluded.slice(0, 300),
    dataset,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(report, null, 1));
  console.log(JSON.stringify({ out: OUT, ...report.stats }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
