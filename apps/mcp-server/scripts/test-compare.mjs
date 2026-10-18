/**
 * Offline tests for 0.4.2: like-for-like compare_inn_prices (dosage form / route / strength),
 * the optional `form` filter, and duplicate-row collapsing. Appwrite is mocked (globalThis.fetch);
 * every request and returned row is counted so read cost is asserted too.
 * Run: node --test apps/mcp-server/scripts/test-compare.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { handleRpc } from "../src/rpc.mjs";
import { PEER_FETCH, strengthNameVariants } from "../src/catalog.mjs";
import {
  inferForm,
  parseStrength,
  parseStrengthText,
  parsePackCount,
  innKey,
  duplicateKey,
  dedupeRows,
  normalizeFormInput,
} from "../src/product-form.mjs";

let seq = 0;
const doc = (canonical_id, name_en, scientific_name, extra = {}) => ({
  $id: `d${canonical_id}`,
  $updatedAt: `2026-09-${String(10 + (seq++ % 18)).padStart(2, "0")}T00:00:00.000+00:00`,
  canonical_id,
  name_en,
  name_ar: "",
  scientific_name,
  manufacturer: "ACME",
  strength: null,
  dosage_form: null,
  ...extra,
});
const PANTO = "PANTOPRAZOLE";
const PARA = "PARACETAMOL(ACETAMINOPHEN)";
const CEF = "CEFTRIAXONE";
const CATALOG = [
  doc(15009, "CONTROLOC 40MG 14 GASTRO-RESISTANT TABS.", PANTO, { manufacturer: "ACINO", current_price_egp: 188, route: "ORAL.SOLID" }),
  doc(15010, "CONTROLOC 40MG POWDER FOR I.V. INF. VIAL", PANTO, { manufacturer: "ACINO", current_price_egp: 146, route: "INJECTION" }),
  doc(15008, "CONTROLOC 20MG 14 GASTRO-RESISTANT TABS.", PANTO, { manufacturer: "ACINO", current_price_egp: 100 }),
  doc(26849, "PANTOLOC 40MG 14 TAB.", PANTO, { manufacturer: "MUP", current_price_egp: 102 }),
  doc(78556, "PANTOLOC 40 MG 14 TABS.", PANTO, { manufacturer: "MUP", current_price_egp: 102, $updatedAt: "2026-10-11T00:00:00.000+00:00", barcode: "622" }),
  doc(26850, "PANTOLOC 40MG POWDER FOR I.V. INF. VIAL", PANTO, { manufacturer: "MUP", current_price_egp: 62 }),
  doc(26795, "PANGESTAZOL 40MG 28 TABS.", PANTO, { manufacturer: "MULTICARE", current_price_egp: 204 }),
  doc(27143, "PEPTOLOC 40MG 14 TAB.", PANTO, { manufacturer: "KAHIRA", current_price_egp: 35 }),
  doc(26866, "PANTOTRAZOLIN 40 MG 14 DELAYED RELEASE TABLETS", "PANTOPRAZOLE 40 MG", { manufacturer: "ART", current_price_egp: 90 }),
  doc(10310, "ADOL 500MG 24 CAPLETS", PARA, { manufacturer: "JULPHAR", current_price_egp: 32 }),
  doc(26800, "PANADREX 500 MG 20 TABS.", PARA, { manufacturer: "PHARCO", current_price_egp: 20 }),
  doc(10049, "ABIMOL 150MG/5ML SYRUP 125ML", PARA, { manufacturer: "GSK", current_price_egp: 23, strength: "150mg/5ml" }),
  doc(10088, "ACETALGAN 1 GM/100ML SOL. FOR I.V. VIAL (N/A)", PARA, { manufacturer: "DELTA", current_price_egp: 22.5 }),
  doc(10050, "ABIMOL 300MG 5 RECTAL SUPP.", PARA, { manufacturer: "GSK", current_price_egp: 15 }),
  doc(10312, "ADOL EXTRA 24 CAPLETS", "CAFFEINE+PARACETAMOL(ACETAMINOPHEN)", { manufacturer: "JULPHAR", current_price_egp: 52 }),
  doc(13886, "CEFAXONE 1 GM I.M. VIAL", CEF, { manufacturer: "Pharco", current_price_egp: 69 }),
  doc(13887, "CEFAXONE 1 GM I.V. VIAL", CEF, { manufacturer: "Pharco", current_price_egp: 69 }),
  doc(13968, "CEFTRIAXONE SODIUM 1 GM I.M.VIAL (KAHIRA)", CEF, { manufacturer: "KAHIRA", current_price_egp: 29 }),
  doc(17219, "ENOXIRT 1 GM I.V. VIAL (N/A)", CEF, { manufacturer: "JULPHAR", current_price_egp: 22 }),
  doc(17217, "ENOXIRT 0.5 GM I.M. VIAL (N/A)", CEF, { manufacturer: "JULPHAR", current_price_egp: 16.5 }),
  doc(13891, "CEFAXONE 500MG I.M. VIAL", CEF, { manufacturer: "Pharco", current_price_egp: 49 }),
];

const ftTokens = (s) => String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function ftMatch(field, value) {
  const words = ftTokens(value).filter((w) => [...w].length >= 3);
  if (!words.length) return false;
  const toks = ftTokens(field);
  return words.some((w, i) => (i === words.length - 1 ? toks.some((t) => t.startsWith(w)) : toks.includes(w)));
}
const stats = { calls: 0, reads: 0, log: [], writes: 0 };
const reset = () => Object.assign(stats, { calls: 0, reads: 0, log: [], writes: 0 });
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  stats.calls += 1;
  if (init.method && init.method !== "GET") stats.writes += 1;
  const single = url.pathname.match(/\/documents\/([^/]+)$/);
  if (single) {
    const d = CATALOG.find((x) => x.$id === decodeURIComponent(single[1]));
    stats.reads += 1;
    return d ? json(200, d) : json(404, { message: "Document not found" });
  }
  const queries = url.searchParams.getAll("queries[]").map((q) => JSON.parse(q));
  stats.log.push(queries.map((q) => `${q.method}(${q.attribute || ""}:${q.values.join("|")})`).join(" & "));
  let rows = CATALOG.slice();
  let limit = 25;
  for (const q of queries) {
    if (q.method === "limit") limit = q.values[0];
    else if (q.method === "search") rows = rows.filter((d) => ftMatch(d[q.attribute], q.values[0].replace(/"/g, "")));
    else if (q.method === "equal") rows = rows.filter((d) => q.values.includes(d[q.attribute]));
    else if (q.method === "contains") rows = rows.filter((d) => q.values.some((v) => String(d[q.attribute] || "").toLowerCase().includes(String(v).toLowerCase())));
    else return json(400, { message: `unsupported ${q.method}` });
  }
  const page = rows.slice(0, limit);
  stats.reads += Math.max(1, page.length);
  return json(200, { total: rows.length, documents: page });
};

async function compare(args) {
  const out = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "compare_inn_prices", arguments: args } });
  assert.equal(out.error, undefined);
  return out.result;
}
const ids = (r) => r.structuredContent.alternatives.map((a) => a.canonical_id);

// ---------- pure helpers ----------
test("inferForm: form and route from the product name (catalog dosage_form is empty)", () => {
  const f = (name_en, extra = {}) => inferForm({ name_en, ...extra });
  assert.deepEqual([f("CONTROLOC 40MG POWDER FOR I.V. INF. VIAL").form, f("CONTROLOC 40MG POWDER FOR I.V. INF. VIAL").route], ["injection", "parenteral_iv"]);
  assert.deepEqual([f("CONTROLOC 40MG 14 GASTRO-RESISTANT TABS.").form, f("CONTROLOC 40MG 14 GASTRO-RESISTANT TABS.").route], ["tablet", "oral"]);
  assert.equal(f("CEFAXONE 1 GM I.M. VIAL").route, "parenteral_im");
  assert.equal(f("CEFTRIAXONE SODIUM 1 GM I.M.VIAL (KAHIRA)").route, "parenteral_im");
  assert.equal(f("ABIMOL 150MG/5ML SYRUP 125ML").form, "syrup");
  assert.equal(f("ABIMOL 300MG 5 RECTAL SUPP.").form, "suppository");
  assert.equal(f("CATAFLAM 15MG/ML ORAL DROPS 15 ML").form, "oral_drops");
  assert.equal(f("NEXIUM 10 MG 28 SACHETS").form, "sachet");
  assert.equal(f("ADOL 500MG 24 CAPLETS").form, "tablet");
  assert.equal(f("FUCIDIN 2% CREAM 15 GM").form, "cream");
  assert.equal(f("TOBREX EYE DROPS 5 ML").form, "eye_drops");
  assert.equal(f("Congestal Film-Coated Tablets").form, "tablet");
  assert.equal(f("SOMETHING 10 ML", { route: "ORAL.LIQUID" }).form, "oral_solution");
  assert.equal(f("CONTROLOC", { dosage_form: "Capsule" }).form, "capsule", "a filled dosage_form attribute wins");
});

test("parseStrength: from the name, units normalized, pack volumes ignored", () => {
  assert.equal(parseStrengthText("CONTROLOC 40MG 14 TABS"), "40mg");
  assert.equal(parseStrengthText("ANTOPRAL 40 MG 14 TAB."), "40mg");
  assert.equal(parseStrengthText("AUGMENTIN 1 GM 14 F.C.TABS."), "1000mg");
  assert.equal(parseStrengthText("ENOXIRT 0.5 GM I.M. VIAL"), "500mg");
  assert.equal(parseStrengthText("ABIMOL 150MG/5ML SYRUP 125ML"), "150mg/5ml");
  assert.equal(parseStrengthText("Panadol Extra 500mg/65mg Tablets"), "500mg/65mg");
  assert.equal(parseStrengthText("1 2 3 (ONE TWO THREE) SUSP. 120 ML"), null);
  assert.equal(parseStrengthText("FUCIDIN 2% CREAM 15 GM"), "2%");
  assert.equal(parseStrength({ name_en: "SUSP 120 ML", strength: "120ml" }), null, "a pack volume is not a strength");
  assert.equal(parseStrength({ name_en: "Congestal Tablets", strength: "500mg" }), "500mg", "attribute used only when the name has no number");
  assert.equal(parsePackCount({ name_en: "CONTROLOC 40MG 14 GASTRO-RESISTANT TABS." }), 14);
  assert.equal(parsePackCount({ name_en: "PANTOLOC 40MG 14 E.C. TAB." }), 14);
  assert.equal(parsePackCount({ name_en: "ABIMOL 300MG 5 RECTAL SUPP." }), 5);
  assert.equal(parsePackCount({ name_en: "CEFAXONE 1 GM I.V. VIAL" }), null);
  assert.deepEqual(strengthNameVariants("40mg"), ["40MG", "40 MG"]);
  assert.ok(strengthNameVariants("1000mg").includes("1 GM"));
  assert.ok(strengthNameVariants("500mg").includes("0.5 GM"));
});

test("innKey: same ingredient set across spellings; combinations differ", () => {
  assert.equal(innKey("PARACETAMOL(ACETAMINOPHEN)"), "paracetamol");
  assert.equal(innKey("Paracetamol"), "paracetamol");
  assert.equal(innKey("PANTOPRAZOLE 40 MG"), "pantoprazole");
  assert.equal(innKey("Paracetamol / Caffeine"), innKey("CAFFEINE+PARACETAMOL(ACETAMINOPHEN)"));
  assert.notEqual(innKey("CAFFEINE+PARACETAMOL"), innKey("PARACETAMOL"));
});

test("duplicateKey / dedupeRows: name+strength+form+manufacturer; keeps the most complete, newest row", () => {
  const a = { canonical_id: 1, name_en: "PANTOLOC 40MG 14 TAB.", manufacturer: "MUP", current_price_egp: 102, updated_at: "2026-09-01" };
  const b = { canonical_id: 2, name_en: "PANTOLOC 40 MG 14 TABS", manufacturer: "mup", current_price_egp: 102, barcode: "622", updated_at: "2026-10-01" };
  const c = { canonical_id: 3, name_en: "PANTOLOC 40MG 14 TAB.", manufacturer: "OTHER CO" };
  const d = { canonical_id: 4, name_en: "PANTOLOC 20MG 14 TAB.", manufacturer: "MUP" };
  assert.equal(duplicateKey(a), duplicateKey(b));
  assert.notEqual(duplicateKey(a), duplicateKey(c), "different manufacturer is not a duplicate");
  assert.notEqual(duplicateKey(a), duplicateKey(d), "different strength is not a duplicate");
  const { rows, collapsed } = dedupeRows([a, c, b, d]);
  assert.equal(collapsed, 1);
  assert.deepEqual(rows.map((r) => r.canonical_id), [2, 3, 4], "kept row sits at the group's first position");
  assert.deepEqual(rows[0].duplicates, [{ canonical_id: 1, current_price_egp: 102 }]);
  // A priced row beats an unpriced newer one; a hidden/merged row loses to a visible one.
  const p = { canonical_id: 5, name_en: "X 1MG 10 TAB", current_price_egp: 10, updated_at: "2026-01-01" };
  const q = { canonical_id: 6, name_en: "X 1MG 10 TABS", current_price_egp: null, updated_at: "2026-10-01" };
  assert.equal(dedupeRows([q, p]).rows[0].canonical_id, 5);
  const h = { ...p, canonical_id: 7, is_hidden: true, barcode: "1", updated_at: "2026-12-01" };
  assert.equal(dedupeRows([h, p]).rows[0].canonical_id, 5);
});

test("normalizeFormInput: aliases and route groups", () => {
  assert.deepEqual(normalizeFormInput("Tablets"), { form: "tablet" });
  assert.deepEqual(normalizeFormInput("vial"), { form: "injection" });
  assert.deepEqual(normalizeFormInput("IV"), { route: "parenteral_iv" });
  assert.deepEqual(normalizeFormInput("eye drops"), { form: "eye_drops" });
  assert.equal(normalizeFormInput("banana"), null);
});

// ---------- compare_inn_prices ----------
test("pantoprazole 40mg tablet: no I.V. vial or 20mg rows in the comparison; vials summarised separately", async () => {
  reset();
  const r = await compare({ canonical_id: 15009 });
  const sc = r.structuredContent;
  assert.equal(r.isError, undefined);
  assert.deepEqual(sc.comparison_basis.dosage_form, "tablet");
  assert.equal(sc.comparison_basis.route, "oral");
  assert.equal(sc.comparison_basis.strength, "40mg");
  for (const a of sc.alternatives) {
    assert.equal(a.dosage_form, "tablet");
    assert.equal(a.strength, "40mg");
    assert.doesNotMatch(a.name_en, /VIAL|20MG/);
  }
  assert.ok(!ids(r).includes(15010) && !ids(r).includes(26850) && !ids(r).includes(15008));
  assert.equal(sc.selected.dosage_form, "tablet");
  assert.equal(sc.selected.in_comparison, true);
  const vials = sc.other_groups.find((g) => g.dosage_form === "injection");
  assert.ok(vials && vials.count === 2 && vials.min_egp === 62, JSON.stringify(sc.other_groups));
  assert.ok(sc.max_egp <= 204 && sc.min_egp === 35, `min ${sc.min_egp} max ${sc.max_egp}`);
  // Pantoloc 40mg 14 TAB. and its spacing variant collapse into one row: the newer one with a barcode.
  assert.equal(sc.duplicates_collapsed, 1);
  assert.ok(ids(r).includes(78556) && !ids(r).includes(26849));
  // Unit price when the pack count is in the name; 28-tab pack ranks by per-tablet price.
  const pg = sc.alternatives.find((a) => a.canonical_id === 26795);
  assert.equal(pg.pack_count, 28);
  assert.equal(pg.unit_price_egp, 7.29);
  // Read cost: 1 id lookup + 1 bounded peer query (equal scientific_name + contains strength).
  assert.ok(stats.calls <= 2, `calls=${stats.calls} ${stats.log.join(" ; ")}`);
  assert.ok(stats.log.some((l) => /equal\(scientific_name:PANTOPRAZOLE\) & contains\(name_en:40MG\|40 MG\) & limit\(:50\)/.test(l)), stats.log.join(" ; "));
  assert.ok(stats.reads <= 1 + PEER_FETCH);
  assert.equal(stats.writes, 0);
});

test("the I.V. vial compares only with other 40mg I.V. vials", async () => {
  const sc = (await compare({ canonical_id: 15010 })).structuredContent;
  assert.equal(sc.comparison_basis.dosage_form, "injection");
  assert.equal(sc.comparison_basis.route, "parenteral_iv");
  assert.deepEqual(new Set(sc.alternatives.map((a) => a.canonical_id)), new Set([15010, 26850]));
  assert.equal(sc.min_egp, 62);
  assert.equal(sc.max_egp, 146);
});

test("form filter: query 'controloc' + form 'iv' selects the vial; form 'tablet' keeps tablets", async () => {
  const iv = (await compare({ query: "controloc 40mg", form: "iv" })).structuredContent;
  assert.equal(iv.form_filter, "parenteral_iv");
  assert.equal(iv.selected.canonical_id, 15010);
  assert.ok(iv.alternatives.every((a) => a.route === "parenteral_iv"));
  const tab = (await compare({ query: "controloc 40mg", form: "tablet" })).structuredContent;
  assert.equal(tab.selected.dosage_form, "tablet");
  assert.ok(tab.alternatives.every((a) => a.dosage_form === "tablet" && a.strength === "40mg"));
});

test("form filter for a form the selected product is not in: every strength listed, grouped, no cross-strength vs_cheapest", async () => {
  const sc = (await compare({ canonical_id: 13887, form: "im" })).structuredContent;
  assert.equal(sc.selected.in_comparison, false);
  assert.ok(sc.alternatives.every((a) => a.route === "parenteral_im"));
  assert.equal(sc.comparison_basis.strength, null);
  assert.ok(sc.strength_groups.length >= 2, JSON.stringify(sc.strength_groups));
  assert.equal(sc.vs_cheapest_egp, null);
});

test("ceftriaxone 1 GM I.V. vs I.M.: separate comparisons", async () => {
  const sc = (await compare({ canonical_id: 13887 })).structuredContent;
  assert.equal(sc.comparison_basis.route, "parenteral_iv");
  assert.equal(sc.comparison_basis.strength, "1000mg");
  assert.deepEqual(new Set(sc.alternatives.map((a) => a.canonical_id)), new Set([13887, 17219]));
  assert.ok(sc.other_groups.some((g) => g.route === "parenteral_im" && g.strength === "1000mg" && g.count === 2));
});

test("paracetamol 500mg tablets: no syrup, I.V., suppository or caffeine combination rows", async () => {
  const sc = (await compare({ canonical_id: 10310 })).structuredContent;
  assert.deepEqual(new Set(sc.alternatives.map((a) => a.canonical_id)), new Set([10310, 26800]));
  assert.ok(!sc.alternatives.some((a) => /SYRUP|I\.V\.|SUPP|EXTRA/.test(a.name_en)));
});

test("INN spelling variant ('PANTOPRAZOLE 40 MG') falls back to the full-text INN search", async () => {
  const sc = (await compare({ canonical_id: 26866 })).structuredContent;
  assert.ok(sc.alternative_count >= 3, JSON.stringify(sc.alternatives.map((a) => a.name_en)));
  assert.ok(sc.alternatives.every((a) => a.dosage_form === "tablet" && a.strength === "40mg"));
});

test("unknown form is an invalid-params tool error; not-found stays found:false", async () => {
  const bad = await compare({ query: "controloc", form: "banana" });
  assert.equal(bad.isError, true);
  assert.equal(bad.structuredContent.code, -32602);
  const nf = (await compare({ canonical_id: 999999 })).structuredContent;
  assert.equal(nf.found, false);
});

test("tools/list advertises the form filter and version 0.4.2", async () => {
  const out = await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const t = out.result.tools.find((x) => x.name === "compare_inn_prices");
  assert.equal(t.inputSchema.properties.form.type, "string");
  const init = await handleRpc({ jsonrpc: "2.0", id: 3, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  assert.equal(init.result.serverInfo.version, "0.4.2");
});

test("form filter by dosage form (not route) for a product in another form: paracetamol tablet + form 'syrup'", async () => {
  const sc = (await compare({ canonical_id: 10310, form: "syrup" })).structuredContent;
  assert.equal(sc.form_filter, "syrup");
  assert.deepEqual(sc.alternatives.map((a) => a.canonical_id), [10049]);
  assert.equal(sc.alternatives[0].strength, "150mg/5ml");
  assert.ok(sc.other_groups.some((g) => g.dosage_form === "tablet"));
});

test("dedupe prefers the available pack over its '(N/A)' twin even when the N/A row has more fields", () => {
  const na = { canonical_id: 1, name_en: "PROTOPAN 20 MG 14 CAPS. (N/A)", manufacturer: "P", current_price_egp: 29.5, barcode: "1", category: "x" };
  const ok = { canonical_id: 2, name_en: "PROTOPAN 20 MG 14 CAPS", manufacturer: "P", current_price_egp: 27 };
  assert.equal(dedupeRows([na, ok]).rows[0].canonical_id, 2);
});
