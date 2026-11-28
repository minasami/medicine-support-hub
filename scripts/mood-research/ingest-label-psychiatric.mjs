#!/usr/bin/env node
/**
 * DRY RUN ONLY. Builds a reviewable JSON of mood-related label mentions (and label-documented food
 * interactions) for the top ~100 active ingredients in the LOCAL static catalog.
 *
 *   node scripts/mood-research/ingest-label-psychiatric.mjs [--limit 100] [--out path.json] [--ingredients a,b]
 *
 * - Source: openFDA drug label API (FDA SPL, the same documents DailyMed publishes); each candidate links to
 *   its DailyMed set id. No blogs, no forums.
 * - Writes NOTHING to Appwrite. Every candidate has reviewed_by: null and no score; only a human reviewer
 *   can turn a candidate into a counted claim (docs/MOOD_INDICATOR.md → "Research review").
 * - Ingredients with no FDA label are listed as no_label_found → the UI shows "No verified research data".
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractCandidates, topIngredients } from "./label-extract.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const v = process.argv[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`--${name} needs a value`);
  return v;
};
const LIMIT = Number(arg("limit", "100"));
if (!Number.isInteger(LIMIT) || LIMIT < 1 || LIMIT > 500) throw new Error("--limit must be 1–500");
const OUT = arg("out", path.join(root, "artifacts/mood-research/label-psychiatric-dryrun.json"));
const DELAY_MS = 350; // openFDA without a key: 240 requests/minute

const { ingredientKeysFromScientificName } = await import(pathToFileURL(path.join(root, "apps/web/src/lib/mood-indicator/core.ts")).href).catch(async () => {
  // Node without --experimental-strip-types: use the generated JS copy.
  return import(pathToFileURL(path.join(root, "functions/mood-indicator-service/src/mood-core.js")).href);
});

const dataset = JSON.parse(fs.readFileSync(path.join(root, "apps/web/public/data/egyptian-medicines-dataset.json"), "utf8"));
const medicines = Array.isArray(dataset) ? dataset : dataset.medicines || [];
const explicit = arg("ingredients", "");
const targets = explicit ? explicit.split(",").map((key) => ({ key: key.trim(), products: null })) : topIngredients(medicines, ingredientKeysFromScientificName, LIMIT);

// Egyptian catalogs use INNs; FDA labels use US adopted names for a few ingredients.
const US_NAME = { paracetamol: "acetaminophen", acetylsalicylic_acid: "aspirin", salbutamol: "albuterol", cyclosporin: "cyclosporine", vit_c: "ascorbic acid", vitamin_c: "ascorbic acid" };

async function fetchLabel(key) {
  const name = (US_NAME[key] || key).replace(/_/g, " ").replace(/[^a-z0-9 -]/gi, "");
  if (!name.trim()) return null;
  const url = `https://api.fda.gov/drug/label.json?search=${encodeURIComponent(`openfda.generic_name:"${name}"`)}&limit=5`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`openFDA ${res.status}`);
  const results = (await res.json()).results || [];
  // Prefer a single-ingredient label so a combination product's effects are not attributed to this key.
  const single = results.find((r) => {
    const g = (r.openfda?.generic_name || []).join(" ").toLowerCase();
    return g && !/,| and |\//.test(g) && g.includes(name.toLowerCase());
  });
  return single ? { label: single, combination: false } : results[0] ? { label: results[0], combination: true } : null;
}

const out = { generated_at: new Date().toISOString(), dry_run: true, source: "openFDA drug label API (FDA SPL / DailyMed)", note: "UNREVIEWED CANDIDATES. Not evidence until a reviewer verifies each quote against the linked label.", ingredients: [] };
for (const t of targets) {
  let entry = { key: t.key, catalog_products: t.products };
  try {
    const found = await fetchLabel(t.key);
    if (!found) entry.status = "no_label_found";
    else {
      const { label, combination } = found;
      const c = extractCandidates(label, t.key);
      entry = { ...entry, status: "ok", combination_label: combination, set_id: label.set_id, effective_time: label.effective_time, generic_name: label.openfda?.generic_name?.[0] || null, mood_candidates: c.mood, food_interaction_candidates: c.food };
    }
  } catch (e) {
    entry.status = "error";
    entry.error = String(e.message || e).slice(0, 120);
  }
  out.ingredients.push(entry);
  process.stdout.write(`${entry.status.padEnd(15)} ${t.key}\n`);
  await new Promise((r) => setTimeout(r, DELAY_MS));
}
const summary = out.ingredients.reduce((a, i) => ((a[i.status] = (a[i.status] || 0) + 1), a), {});
out.summary = { ...summary, mood_candidates: out.ingredients.reduce((a, i) => a + (i.mood_candidates?.length || 0), 0), food_interaction_candidates: out.ingredients.reduce((a, i) => a + (i.food_interaction_candidates?.length || 0), 0) };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.summary), "→", path.relative(root, OUT));
