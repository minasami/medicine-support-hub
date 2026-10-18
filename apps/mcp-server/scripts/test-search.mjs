/**
 * Offline regression tests for catalog search / get_medicine (v0.4.1, dedupe since 0.4.2).
 * Run: node --test apps/mcp-server/scripts/test-search.mjs
 * The Appwrite backend is mocked: globalThis.fetch is replaced by a tiny in-memory imitation of the
 * medicines collection (MariaDB-style full-text: a search clause matches when ANY of its words is a
 * token of the field, the last word as a prefix; separate clauses are ANDed; words < 3 chars ignored).
 * Every request and returned row is counted so read cost is asserted too.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { handleRpc } from "../src/rpc.mjs";
import { searchMedicinesDetailed, getMedicine, MAX_FALLBACK_QUERIES, FALLBACK_FETCH } from "../src/catalog.mjs";
import { normalizeKey, cleanForDb, parseQuery, editDistance, arabicSkeleton } from "../src/search-text.mjs";

const doc = (canonical_id, name_en, extra = {}) => ({ $id: `d${canonical_id}`, canonical_id, name_en, name_ar: "", scientific_name: "", ...extra });
const CATALOG = [
  doc(1004, "Cataflam 50mg Sugar-Coated Tablets", { name_ar: "كاتافلام", scientific_name: "diclofenac potassium" }),
  doc(1010, "PANADOL ACTIFAST 20 TAB $", { scientific_name: "paracetamol" }),
  doc(1013, "Nexium 40mg Gastro-Resistant Tablets", { scientific_name: "esomeprazole" }),
  doc(1201, "PANADOL EXTRA 24 F.C. TAB #", { scientific_name: "paracetamol caffeine" }),
  doc(1202, "PANADOL COLD & FLU DAY 24 F.C. TABS #", { scientific_name: "paracetamol" }),
  doc(1247, "LOREAL ELVIVE EXTRAORDINARY OIL REPLA 300ML"),
  doc(1541, "ACTIV ATING GEL EXTRA SHIN 450G"),
  doc(1911, "ALGABO HAIR GEL EXTRA STRONG 150 GM"),
  doc(10013, "9999999999RR"),
  doc(10566, "ALENDEX 40MG 14 TAB."),
  doc(10685, "ALKOR 40MG 14 F.C. TAB."),
  doc(11841, "AUGMENTIN 1 GM 14 F.C.TABS.", { name_ar: "أوجمنتين", scientific_name: "amoxicillin clavulanic acid" }),
  doc(11849, "AUGMENTIN 625 MG 10 F.C.TABS.", { name_ar: "أوجمنتين", scientific_name: "amoxicillin clavulanic acid" }),
  doc(13210, "BRUFEN 100MG/5ML SYRUP 150ML", { name_ar: "بروفين", scientific_name: "ibuprofen" }),
  doc(13212, "BRUFEN 400 MG 30 TABS.", { name_ar: "بروفين", scientific_name: "ibuprofen" }),
  doc(13812, "CATAFLAM 15MG/ML ORAL DROPS 15 ML", { name_ar: "كتافلام", scientific_name: "diclofenac potassium" }),
  doc(13814, "CATAFLAM 50 MG 20 SUGAR C.TABS.", { name_ar: "كتافلام", scientific_name: "diclofenac potassium" }),
  doc(15008, "CONTROLOC 20MG 14 GASTRO-RESISTANT TABS.", { name_ar: "كونترولوك", scientific_name: "pantoprazole" }),
  doc(15009, "CONTROLOC 40MG 14 GASTRO-RESISTANT TABS.", { name_ar: "كونترولوك", scientific_name: "pantoprazole" }),
  doc(15010, "CONTROLOC 40MG POWDER FOR I.V. INF. VIAL", { name_ar: "كونترولوك", scientific_name: "pantoprazole" }),
  doc(15100, "CONTRACTUBEX GEL 20 GM"),
  doc(25343, "NEXIBRONCH SYRUP 200 ML"),
  doc(25369, "NEXIUM 10 MG 28 SACHETS", { scientific_name: "esomeprazole" }),
  doc(25371, "NEXIUM 20 MG 28 F.C.TABS.", { scientific_name: "esomeprazole" }),
  doc(26766, "PANADOL EXTRA 24 F.C. TABS.", { scientific_name: "paracetamol caffeine" }),
  doc(26800, "PANADREX 500 MG 20 TABS.", { scientific_name: "paracetamol" }),
  doc(30001, "PANTOPRAZOLE 40 MG 14 TABS.", { scientific_name: "pantoprazole" }),
  doc(30002, "ZURCAL 40 MG 14 TABS.", { name_ar: "زوركال", scientific_name: "pantoprazole" }),
];
for (let i = 0; i < 30; i++) CATALOG.push(doc(50000 + i, `GENERIC FILLER ${i} EXTRA CREAM 50 GM`));

const ftTokens = (s) => String(s || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function ftMatch(field, value) {
  const words = ftTokens(value).filter((w) => [...w].length >= 3);
  if (!words.length) return false;
  const toks = ftTokens(field);
  return words.some((w, i) => (i === words.length - 1 ? toks.some((t) => t.startsWith(w)) : toks.includes(w)));
}

const stats = { calls: 0, reads: 0, log: [] };
function resetStats() {
  stats.calls = 0;
  stats.reads = 0;
  stats.log = [];
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  stats.calls += 1;
  const single = url.pathname.match(/\/documents\/([^/]+)$/);
  if (single) {
    const d = CATALOG.find((x) => x.$id === decodeURIComponent(single[1]));
    stats.reads += 1;
    stats.log.push(`get ${single[1]}`);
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
    else return json(400, { message: `unsupported ${q.method}` });
  }
  const page = rows.slice(0, limit);
  stats.reads += Math.max(1, page.length);
  return json(200, { total: rows.length, documents: page });
};

async function tool(name, args) {
  const out = await handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  assert.equal(out.error, undefined, "tool problems must not be JSON-RPC protocol errors");
  return out.result;
}
const names = (r) => r.structuredContent.items.map((i) => i.name_en);

// ---------- Bug 1: get_medicine never returns a different id ----------
test("get_medicine: nonexistent canonical_id is a clear not-found, never another record", async () => {
  resetStats();
  const r = await tool("get_medicine", { id: "999999999" });
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.found, false);
  assert.equal(r.structuredContent.item, null);
  assert.equal(r.structuredContent.id, "999999999");
  assert.match(r.structuredContent.message, /No catalog product/);
  assert.ok(!stats.log.some((l) => l.startsWith("search")), "no full-text fallback for ids");
  assert.ok(stats.calls <= 2);
});

test("get_medicine: existing canonical_id and document id resolve to exactly that record", async () => {
  const a = await tool("get_medicine", { id: "15009" });
  assert.equal(a.structuredContent.found, true);
  assert.equal(a.structuredContent.item.canonical_id, 15009);
  const b = await tool("get_medicine", { id: "d13212" });
  assert.equal(b.structuredContent.item.document_id, "d13212");
  assert.equal((await getMedicine(" 10013 ")).canonical_id, 10013);
  assert.equal(await getMedicine("nope-id"), null);
});

test("get_medicine: empty id is an invalid-params tool error", async () => {
  for (const id of ["", "   ", undefined]) {
    const r = await tool("get_medicine", id === undefined ? {} : { id });
    assert.equal(r.isError, true);
    assert.equal(r.structuredContent.code, -32602);
  }
});

// ---------- Bug 2: multi-word queries require every token ----------
test("'controloc 40mg' returns Controloc 40mg rows only, Controloc first", async () => {
  resetStats();
  const r = await tool("search_medicines", { query: "controloc 40mg" });
  const n = names(r);
  assert.ok(n.length >= 2, n.join(" | "));
  for (const x of n) assert.match(x, /CONTROLOC 40MG/);
  assert.ok(!n.some((x) => /NEXIUM|ALENDEX|ALKOR/i.test(x)));
  assert.ok(stats.calls <= 3, `calls=${stats.calls}`);
  assert.ok(stats.reads <= 8 + FALLBACK_FETCH + 1, `reads=${stats.reads}`);
});

test("'Panadol Extra' matches Panadol Extra, not hair gels / other EXTRA products", async () => {
  const r = await tool("search_medicines", { query: "Panadol Extra" });
  const n = names(r);
  assert.ok(n.length >= 1);
  for (const x of n) assert.match(x, /panadol extra/i);
  assert.ok(!n.some((x) => /GEL|LOREAL|FILLER/i.test(x)));
  // 0.4.2: "PANADOL EXTRA 24 F.C. TAB #" and "PANADOL EXTRA 24 F.C. TABS." are the same product
  // (same normalized name + strength + form + manufacturer) and are collapsed into one row.
  assert.equal(n.length, 1, n.join(" | "));
  assert.equal(r.structuredContent.duplicates_collapsed, 1);
  assert.equal(r.structuredContent.items[0].duplicates.length, 1);
});

test("strength spacing: 'cataflam 50mg' still finds 'CATAFLAM 50 MG' (one bounded brand-only refetch)", async () => {
  resetStats();
  const r = await tool("search_medicines", { query: "Cataflam 50 mg tablets" });
  const n = names(r);
  assert.ok(n.some((x) => x === "CATAFLAM 50 MG 20 SUGAR C.TABS."), n.join(" | "));
  assert.ok(n.every((x) => /cataflam 50 ?mg/i.test(x)));
  assert.ok(stats.calls <= 2 + MAX_FALLBACK_QUERIES);
});

test("ranking: exact brand first-word before brand elsewhere, stable within ties", async () => {
  const r = await searchMedicinesDetailed("pantoprazole", 8);
  // name_en hit first, then scientific_name hits (Controloc/Zurcal) for the same INN
  assert.equal(r.items[0].name_en, "PANTOPRAZOLE 40 MG 14 TABS.");
  assert.ok(r.items.some((i) => i.name_en.startsWith("CONTROLOC")));
});

// ---------- Bug 3: typo tolerance, bounded ----------
for (const [q, want] of [["Augmentn", /^AUGMENTIN/], ["Panadool", /^PANADOL/i], ["Brufin", /^BRUFEN/], ["controlok", /^CONTROLOC/], ["Nexiumm", /^NEXIUM/i]]) {
  test(`typo '${q}' finds ${want} with at most ${MAX_FALLBACK_QUERIES} extra queries`, async () => {
    resetStats();
    const r = await tool("search_medicines", { query: q });
    const n = names(r);
    assert.ok(n.length > 0, `no results for ${q}`);
    assert.match(n[0], want);
    assert.ok(n.every((x) => want.test(x)), n.join(" | "));
    assert.ok(r.structuredContent.corrected_brand, "corrected_brand reported");
    assert.notEqual(r.structuredContent.match_strategy, "all_tokens");
    assert.ok(stats.calls <= 2 + MAX_FALLBACK_QUERIES, `calls=${stats.calls}`);
    assert.ok(stats.reads <= 2 + MAX_FALLBACK_QUERIES * FALLBACK_FETCH, `reads=${stats.reads}`);
  });
}

test("typo + strength: 'controlok 40mg' finds Controloc 40mg", async () => {
  const n = names(await tool("search_medicines", { query: "controlok 40mg" }));
  assert.ok(n.length > 0);
  for (const x of n) assert.match(x, /CONTROLOC 40MG/);
});

test("nonsense query returns nothing cheaply (no 40-row scan)", async () => {
  resetStats();
  const r = await tool("search_medicines", { query: "xyzqwv" });
  assert.equal(r.structuredContent.count, 0);
  assert.ok(stats.calls <= 2 + MAX_FALLBACK_QUERIES);
  assert.ok(stats.reads <= 2 + MAX_FALLBACK_QUERIES, `reads=${stats.reads}`);
});

test("exact hits cost no more than before (one list call when the page fills)", async () => {
  resetStats();
  const r = await tool("search_medicines", { query: "Panadol", limit: 3 });
  assert.equal(r.structuredContent.count, 3);
  assert.equal(stats.calls, 1);
  assert.ok(stats.reads <= 3);
});

// ---------- Bug 4: empty query ----------
test("empty / whitespace / bidi-only query is an invalid-params tool error with no backend call", async () => {
  for (const query of ["", "   ", "\u200f\u202b", "...", undefined]) {
    resetStats();
    const r = await tool("search_medicines", query === undefined ? {} : { query });
    assert.equal(r.isError, true, JSON.stringify(query));
    assert.equal(r.structuredContent.code, -32602);
    assert.equal(stats.calls, 0);
  }
  const r = await tool("search_medicines", { query: 42 });
  assert.equal(r.isError, true);
});

// ---------- Arabic normalisation ----------
test("Arabic normaliser: alef variants, taa marbuta, alef maqsura, tatweel, diacritics, bidi, digits", () => {
  const cases = [["أَنْتِينَال", "انتينال"], ["إسبرين", "اسبرين"], ["آمـــوكسيل", "اموكسيل"], ["ميلجة", "ميلجه"],
    ["مستشفى", "مستشفي"], ["٥٠٠ مجم", "500مجم"], ["\u202bبنادول\u202c", "بنادول"], ["Panadol 500 mg", "panadol 500mg"]];
  for (const [input, want] of cases) assert.equal(normalizeKey(input), want, input);
  assert.equal(cleanForDb("أَوجـمنتين\u200f"), "أوجمنتين", "DB form strips marks but keeps letters as stored");
  assert.equal(arabicSkeleton("كاتافلام"), arabicSkeleton("كتافلام"));
  assert.equal(editDistance("controlok", "controloc"), 1);
  assert.equal(editDistance("brufin", "brufen"), 1);
  assert.deepEqual(parseQuery("controloc 40mg").dbTokens, ["controloc", "40mg"]);
});

test("كتافلام and كاتافلام return the same Cataflam set", async () => {
  const a = names(await tool("search_medicines", { query: "كتافلام" }));
  const b = names(await tool("search_medicines", { query: "كاتافلام" }));
  const c = names(await tool("search_medicines", { query: "كَتـافلام\u200f" }));
  assert.ok(a.length >= 3, a.join(" | "));
  assert.deepEqual(a, b);
  assert.deepEqual(a, c);
  for (const x of a) assert.match(x, /cataflam/i);
});

test("Arabic query with hamza variant still matches via name_ar", async () => {
  const n = names(await tool("search_medicines", { query: "أوجمنتين" }));
  assert.ok(n.length >= 1 && n.every((x) => /AUGMENTIN/.test(x)), n.join(" | "));
});
