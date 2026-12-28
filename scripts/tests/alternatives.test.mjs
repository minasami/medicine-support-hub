import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  ALTERNATIVES_SAFETY_NOTE_AR,
  ALTERNATIVES_SAFETY_NOTE_EN,
  alternativesDisplayName,
  alternativesPageTitle,
  alternativesShellSeo,
  buildAlternativesJsonLd,
  buildAlternativesPageSeo,
  collectSameIngredientAlternatives,
  groupAlternatives,
  hasEnoughAlternatives,
  isMedicineAlternativesPath,
  parseMedicineAlternativesId,
  sameStrengthAndForm,
  ingredientKey,
  pickCanonicalAlternativeSeed,
  prioritizeRecordedIngredients,
  selectCanonicalAlternativePages,
  selectPrerenderAlternativePages,
  uniqueRecordedIngredients,
} from "../../apps/web/src/lib/medicine-alternatives.ts";
import { productJsonLdHasForbiddenKeys } from "../../apps/web/src/lib/product-jsonld.ts";
import {
  ACTIVE_INGREDIENT_PLACEHOLDER,
  applySeoShell,
  expandAlternativeCandidates,
  fetchAlternativeSeedRecords,
  fetchMedicinesByScientificName,
  prerenderPublicSeo,
} from "../seo-prerender.mjs";

const template = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="canonical" href="https://medicinesupport.app/" />
    <title>MedS Hub | Connected Healthcare and Medicines Platform</title>
    <meta name="description" content="Home description." />
    <script type="module" crossorigin src="/assets/index-test.js"></script>
  </head>
  <body>
    <div id="root"><div id="msh-boot">Loading MedS Hub…</div></div>
  </body>
</html>
`;

function product(overrides = {}) {
  return {
    $createdAt: "2026-10-01T00:00:00.000+00:00",
    canonical_id: 100,
    name_en: "Concor 5mg",
    name_ar: "كونكور 5 مجم",
    scientific_name: "Bisoprolol Fumarate",
    strength: "5 mg",
    dosage_form: "Film-coated tablet",
    manufacturer: "Kahira",
    description: "Verified beta blocker tablet.",
    is_hidden: false,
    lifecycle_status: "published",
    source_kind: "eda",
    merged_into_id: null,
    merged_into_canonical_id: null,
    ...overrides,
  };
}

describe("alternatives URL and grouping", () => {
  it("parses numeric per-medicine paths and leaves class collections alone", () => {
    assert.equal(parseMedicineAlternativesId("1002"), 1002);
    assert.equal(parseMedicineAlternativesId("01002"), 1002);
    assert.equal(parseMedicineAlternativesId("Beta blockers"), null);
    assert.equal(parseMedicineAlternativesId("5-mg"), null);
    assert.equal(isMedicineAlternativesPath("/alternatives/1002"), true);
    assert.equal(isMedicineAlternativesPath("/alternatives/1002/"), true);
    assert.equal(isMedicineAlternativesPath("/alternatives/ACE%20Inhibitors"), false);
    assert.equal(isMedicineAlternativesPath("/drug/1002"), false);
  });

  it("groups same strength and form first, and does not invent a match when data is missing", () => {
    const subject = product();
    const same = product({ canonical_id: 101, name_en: "Bisoprolol 5", name_ar: "بيسوبرولول 5", manufacturer: "EIPICO", strength: "5mg", dosage_form: "film coated tablet" });
    const otherStrength = product({ canonical_id: 102, name_en: "Concor 10mg", name_ar: "كونكور 10 مجم", strength: "10 mg", dosage_form: "Film-coated tablet" });
    const missingForm = product({ canonical_id: 103, name_en: "Biso 5 no form", name_ar: null, dosage_form: null });
    const otherInn = product({ canonical_id: 200, name_en: "Panadol", scientific_name: "Paracetamol", strength: "5 mg", dosage_form: "Film-coated tablet" });
    const catalog = [subject, same, otherStrength, missingForm, otherInn];
    const alternatives = collectSameIngredientAlternatives(subject, catalog);
    assert.equal(alternatives.length, 3);
    assert.equal(alternatives.some((row) => row.canonical_id === 200), false);
    assert.equal(sameStrengthAndForm(subject, same), true);
    assert.equal(sameStrengthAndForm(subject, otherStrength), false);
    assert.equal(sameStrengthAndForm(subject, missingForm), false);

    const groups = groupAlternatives(subject, alternatives);
    assert.equal(groups[0].kind, "same-strength-form");
    assert.deepEqual(groups[0].items.map((row) => row.canonical_id), [101]);
    assert.equal(groups[1].kind, "other");
    assert.deepEqual(groups[1].items.map((row) => row.canonical_id), [103, 102]);
  });

  it("skips thin pages unless at least two real alternatives exist", () => {
    const subject = product();
    const one = product({ canonical_id: 101, name_en: "Only one" });
    const two = product({ canonical_id: 102, name_en: "Second" });
    assert.equal(hasEnoughAlternatives(collectSameIngredientAlternatives(subject, [subject, one])), false);
    assert.equal(hasEnoughAlternatives(collectSameIngredientAlternatives(subject, [subject, one, two])), true);

    const selected = selectPrerenderAlternativePages([subject, one], { limit: 50 });
    assert.equal(selected.length, 0);
    const enough = selectPrerenderAlternativePages([subject, one, two], { limit: 50 });
    assert.equal(enough.length, 3);
    assert.deepEqual(enough.map((page) => page.subject.canonical_id), [100, 101, 102]);
    assert.equal(selectPrerenderAlternativePages([subject, one, two], { limit: 1 }).length, 1);
  });

  it("ignores placeholder scientific_name values and does not treat them as a shared ingredient", () => {
    const placeholders = [
      "Active Ingredient",
      "Active Ingredients",
      "Active Pharmaceutical Ingredients",
      "N/A",
      "-",
      "Unknown",
    ];
    for (const scientific_name of placeholders) {
      const subject = product({ scientific_name });
      const other = product({ canonical_id: 101, name_en: "Other", scientific_name });
      const third = product({ canonical_id: 102, name_en: "Third", scientific_name });
      assert.equal(ingredientKey(subject), null, scientific_name);
      assert.deepEqual(collectSameIngredientAlternatives(subject, [subject, other, third]), []);
    }
    const selected = selectPrerenderAlternativePages(
      placeholders.flatMap((scientific_name, index) => [
        product({ canonical_id: 300 + index, name_en: `P${index}`, scientific_name }),
        product({ canonical_id: 400 + index, name_en: `Q${index}`, scientific_name }),
        product({ canonical_id: 500 + index, name_en: `R${index}`, scientific_name }),
      ]),
      { limit: 50 },
    );
    assert.equal(selected.length, 0);
    assert.deepEqual(
      uniqueRecordedIngredients([
        product({ scientific_name: "Active Ingredient" }),
        product({ canonical_id: 101, scientific_name: "Bisoprolol Fumarate" }),
        product({ canonical_id: 102, scientific_name: "bisoprolol fumarate" }),
      ]),
      ["Bisoprolol Fumarate"],
    );
  });

  it("emits alternatives pages only for requested subjects even when the catalog has more siblings", () => {
    const subject = product({ canonical_id: 1002 });
    const alt1 = product({ canonical_id: 5000, name_en: "Biso 5000", name_ar: "بيسو 5000" });
    const alt2 = product({ canonical_id: 5001, name_en: "Biso 5001", name_ar: "بيسو 5001" });
    const pages = selectPrerenderAlternativePages([subject, alt1, alt2], {
      limit: 50,
      subjects: [subject],
    });
    assert.deepEqual(pages.map((page) => page.subject.canonical_id), [1002]);
    assert.equal(pages[0].alternatives.length, 2);
    assert.deepEqual(selectPrerenderAlternativePages([subject, alt1, alt2], { limit: 50, subjects: [] }), []);
  });

  it("emits one canonical page per ingredient group and points member SEO at the seed", () => {
    const seed = product({ canonical_id: 1002 });
    const later = product({ canonical_id: 8001, name_en: "Biso later", name_ar: "لاحق" });
    const later2 = product({ canonical_id: 8002, name_en: "Biso 2", name_ar: "ثاني" });
    const otherSeed = product({
      canonical_id: 50,
      scientific_name: "Ibuprofen",
      name_en: "Brufen",
      name_ar: "بروفين",
    });
    const otherA = product({ canonical_id: 60, scientific_name: "Ibuprofen", name_en: "Ibu A", name_ar: "أ" });
    const otherB = product({ canonical_id: 70, scientific_name: "Ibuprofen", name_en: "Ibu B", name_ar: "ب" });
    const pages = selectCanonicalAlternativePages([later, later2, seed, otherA, otherB, otherSeed], { limit: 50 });
    assert.deepEqual(pages.map((page) => page.subject.canonical_id), [50, 1002]);
    assert.equal(pages[0].alternatives.length, 2);
    assert.equal(pages[1].alternatives.length, 2);
    assert.equal(pickCanonicalAlternativeSeed([later2, later, seed])?.canonical_id, 1002);
    assert.deepEqual(prioritizeRecordedIngredients([seed, later, later2, otherSeed], 10), [
      "Bisoprolol Fumarate",
      "Ibuprofen",
    ]);
    const seo = buildAlternativesPageSeo({ subject: later, alternatives: [seed, later2] });
    assert.equal(seo.path, "/alternatives/1002");
    assert.equal(seo.canonicalPath, "/alternatives/1002");
    assert.match(JSON.stringify(seo.jsonLd), /alternatives\/1002/);
    const urls = (seo.jsonLd?.itemListElement || []).map((entry) => entry?.url);
    assert.deepEqual([...urls].sort(), [
      "https://medicinesupport.app/drug/1002/",
      "https://medicinesupport.app/drug/8001/",
      "https://medicinesupport.app/drug/8002/",
    ]);
    assert.equal(new Set(urls).size, urls.length);
    assert.equal(seo.jsonLd?.numberOfItems, 3);
  });

});

describe("alternatives SEO shells", () => {
  it("uses an Arabic-first title, skips thin pages, and never emits Offer or price", () => {
    const subject = product({ name_en: "Concor $' 5mg", name_ar: "كونكور $' 5مجم" });
    const alt1 = product({ canonical_id: 101, name_en: "Biso A", name_ar: "بيسو أ" });
    const alt2 = product({ canonical_id: 102, name_en: "Biso B", name_ar: "بيسو ب" });
    const name = alternativesDisplayName(subject);
    assert.equal(name, "كونكور $' 5مجم");
    assert.equal(alternativesPageTitle(name), "بدائل كونكور $' 5مجم ومثائله | MedS Hub");

    const thin = alternativesShellSeo(subject, [alt1]);
    assert.equal(thin, null);
    const hiddenSeo = buildAlternativesPageSeo({ subject, alternatives: [alt1], unavailable: false });
    assert.match(hiddenSeo.robots, /noindex/);
    assert.equal(hiddenSeo.jsonLd, null);

    const seo = alternativesShellSeo(subject, [alt1, alt2]);
    assert.ok(seo);
    assert.equal(seo.path, "/alternatives/100");
    assert.equal(seo.title, "بدائل كونكور $' 5مجم ومثائله | MedS Hub");
    assert.match(seo.description, /بدائل ومثائل/);
    assert.match(seo.description, /same recorded active ingredient/i);
    assert.match(seo.description, /EDA/);
    assert.ok(ALTERNATIVES_SAFETY_NOTE_AR.length > 20);
    assert.ok(ALTERNATIVES_SAFETY_NOTE_EN.includes("EDA"));
    assert.equal(productJsonLdHasForbiddenKeys(seo.jsonLd).length, 0);
    assert.equal(seo.jsonLd["@type"], "ItemList");
    assert.equal(seo.jsonLd.numberOfItems, 3);
    const types = JSON.stringify(seo.jsonLd);
    // Each listed medicine is a plain ListItem. These records carry no price and no offer of their
    // own, so nothing here may claim to be a Product.
    assert.doesNotMatch(types, /"@type":"Product"/);
    assert.match(types, /"@type":"ListItem"/);
    assert.doesNotMatch(types, /Offer/);
    assert.doesNotMatch(types, /"price"/);
    assert.doesNotMatch(types, /availability/);
    const first = seo.jsonLd.itemListElement[0];
    assert.equal(first["@type"], "ListItem");
    assert.equal(first.name, "كونكور $' 5مجم");
    assert.equal(first.url, "https://medicinesupport.app/drug/100/");
    assert.equal("item" in first, false);

    const html = applySeoShell(template, seo);
    assert.match(html, /<title>بدائل كونكور \$' 5مجم ومثائله \| MedS Hub<\/title>/);
    assert.match(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/alternatives\/100\/"/);
    assert.match(html, /application\/ld\+json/);
    assert.doesNotMatch(html, /\$`/);
    assert.doesNotMatch(html, /\$&/);
    // replace-callback escaping must not expand $' in the product name
    assert.match(html, /كونكور \$\\u0027 5مجم|كونكور \$' 5مجم|كونكور \$&#39; 5مجم/);
    assert.doesNotMatch(html, /Offer/);
  });

  it("prerenders only eligible alternatives pages and adds sitemaps/alternatives.xml", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "alternatives-prerender-"));
    try {
      const hidden = product({ canonical_id: 9, name_en: "Hidden", name_ar: "مخفي", is_hidden: true });
      const subject = product({ canonical_id: 1002 });
      const alt1 = product({ canonical_id: 1003, name_en: "Bisoprolol EIPICO 5mg", name_ar: "بيسوبرولول إيبيكو" });
      const alt2 = product({ canonical_id: 1004, name_en: "Concor 10mg", name_ar: "كونكور 10", strength: "10 mg" });
      const lonely = product({
        canonical_id: 2000,
        name_en: "Lonely",
        name_ar: "منفرد",
        scientific_name: "Unique Ingredient",
      });
      const placeholderA = product({
        canonical_id: 3001,
        name_en: "Placeholder A",
        name_ar: "وهمي أ",
        scientific_name: "Active Ingredient",
        strength: "5 mg",
        dosage_form: "Film-coated tablet",
      });
      const placeholderB = product({
        canonical_id: 3002,
        name_en: "Placeholder B",
        name_ar: "وهمي ب",
        scientific_name: "Active Ingredient",
        strength: "5 mg",
        dosage_form: "Film-coated tablet",
      });
      const placeholderC = product({
        canonical_id: 3003,
        name_en: "Placeholder C",
        name_ar: "وهمي ج",
        scientific_name: "Active Ingredient",
        strength: "5 mg",
        dosage_form: "Film-coated tablet",
      });
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: '<Route path="/medicines" component={X} />',
        products: [hidden, subject, alt1, alt2, lonely, placeholderA, placeholderB, placeholderC],
        companies: [],
        fetchLive: false,
      });
      assert.equal(result.products, 7);
      assert.equal(result.alternatives, 1);
      assert.ok(result.sitemaps.files.includes("alternatives.xml"));

      const index = await readFile(path.join(dir, "sitemap.xml"), "utf8");
      const alternativesMap = await readFile(path.join(dir, "sitemaps", "alternatives.xml"), "utf8");
      assert.match(index, /sitemaps\/alternatives\.xml/);
      assert.match(alternativesMap, /https:\/\/medicinesupport\.app\/alternatives\/1002\//);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/1003\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/1004\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/9\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/2000\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/3001\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/3002\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/3003\/?</);

      const html = await readFile(path.join(dir, "alternatives", "1002", "index.html"), "utf8");
      assert.match(html, /<title>بدائل كونكور 5 مجم ومثائله \| MedS Hub<\/title>/);
      assert.match(html, /rel="canonical" href="https:\/\/medicinesupport\.app\/alternatives\/1002\/"/);
      assert.match(html, /"@type":"ItemList"/);
      assert.doesNotMatch(html, /Offer/);
      const jsonLd = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)[1];
      const parsed = JSON.parse(jsonLd);
      assert.equal(parsed["@type"], "ItemList");
      assert.equal(productJsonLdHasForbiddenKeys(parsed).length, 0);

      const thinExists = await readFile(path.join(dir, "alternatives", "2000", "index.html"), "utf8").then(
        () => true,
        () => false,
      );
      const hiddenExists = await readFile(path.join(dir, "alternatives", "9", "index.html"), "utf8").then(
        () => true,
        () => false,
      );
      const placeholderExists = await readFile(path.join(dir, "alternatives", "3001", "index.html"), "utf8").then(
        () => true,
        () => false,
      );
      assert.equal(thinExists, false);
      assert.equal(hiddenExists, false);
      assert.equal(placeholderExists, false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("indexed scientific_name expansion", () => {
  it("fetches same-ingredient siblings for batch subjects and does not query placeholders or emit sibling-only pages", async () => {
    const subject = product({ canonical_id: 1002 });
    const placeholder = product({
      canonical_id: 1001,
      name_en: "Placeholder tool",
      name_ar: "أداة",
      scientific_name: "Active Ingredient",
    });
    const lonely = product({
      canonical_id: 2000,
      name_en: "Lonely",
      name_ar: "منفرد",
      scientific_name: "Unique Ingredient",
    });
    const siblingA = product({ canonical_id: 8001, name_en: "Bisoprolol EIPICO", name_ar: "بيسوبرولول إيبيكو" });
    const siblingB = product({ canonical_id: 8002, name_en: "Concor 10mg", name_ar: "كونكور 10", strength: "10 mg" });
    const batch = [placeholder, subject, lonely];
    const siblingsByInn = {
      "Bisoprolol Fumarate": [subject, siblingA, siblingB],
      "Unique Ingredient": [lonely],
    };
    const queried = [];
    const fetcher = async ({ collection, queries }) => {
      if (collection !== "medicines") return [];
      const equal = queries.find((query) => query.method === "equal" && query.attribute === "scientific_name");
      const offset = queries.find((query) => query.method === "offset")?.values?.[0] || 0;
      const limit = queries.find((query) => query.method === "limit")?.values?.[0] || 100;
      if (equal) {
        const inn = equal.values[0];
        queried.push(inn);
        return (siblingsByInn[inn] || []).slice(offset, offset + limit);
      }
      return batch.slice(offset, offset + limit);
    };

    const expansion = await expandAlternativeCandidates(
      { medicines: "medicines" },
      batch,
      { fetcher, queryLimit: 80, perIngredientLimit: 100 },
    );
    assert.deepEqual(queried, ["Bisoprolol Fumarate", "Unique Ingredient"]);
    assert.equal(expansion.queries, 2);
    assert.equal(expansion.added, 2);
    assert.equal(expansion.catalog.some((row) => row.canonical_id === 8001), true);

    const dir = await mkdtemp(path.join(os.tmpdir(), "alternatives-expand-"));
    try {
      queried.length = 0;
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: '<Route path="/medicines" component={X} />',
        fetchLive: true,
        fetcher,
      });
      assert.equal(result.products, 3);
      assert.equal(result.alternatives, 1);
      assert.equal(result.alternativesIngredientQueries, 2);
      assert.equal(result.alternativesExpanded, 2);
      assert.ok(result.sitemaps.files.includes("alternatives.xml"));
      assert.deepEqual(queried, ["Bisoprolol Fumarate", "Unique Ingredient"]);

      const alternativesMap = await readFile(path.join(dir, "sitemaps", "alternatives.xml"), "utf8");
      assert.match(alternativesMap, /https:\/\/medicinesupport\.app\/alternatives\/1002\//);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/8001\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/8002\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/1001\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/2000\/?</);

      const html = await readFile(path.join(dir, "alternatives", "1002", "index.html"), "utf8");
      assert.match(html, /<title>بدائل كونكور 5 مجم ومثائله \| MedS Hub<\/title>/);
      assert.match(html, /"@type":"ItemList"/);
      assert.doesNotMatch(html, /Offer/);
      const siblingPage = await readFile(path.join(dir, "alternatives", "8001", "index.html"), "utf8").then(
        () => true,
        () => false,
      );
      assert.equal(siblingPage, false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("does not query placeholder INNs and stops pagination at the scan cap", async () => {
    let calls = 0;
    const hiddenPage = Array.from({ length: 10 }, (_, index) =>
      product({
        canonical_id: 9000 + index,
        name_en: `Hidden ${index}`,
        is_hidden: true,
        scientific_name: "Bisoprolol Fumarate",
      }),
    );
    const fetcher = async ({ queries }) => {
      calls += 1;
      const offset = queries.find((query) => query.method === "offset")?.values?.[0] || 0;
      return hiddenPage.map((row, index) => ({ ...row, canonical_id: 9000 + offset + index }));
    };
    assert.deepEqual(await fetchMedicinesByScientificName({ medicines: "medicines" }, "Active Ingredient", { fetcher, limit: 5, pageSize: 10 }), []);
    assert.equal(calls, 0);
    assert.deepEqual(await fetchMedicinesByScientificName({ medicines: "medicines" }, "Bisoprolol Fumarate", { fetcher, limit: 0 }), []);
    const rows = await fetchMedicinesByScientificName({ medicines: "medicines" }, "Bisoprolol Fumarate", {
      fetcher,
      limit: 5,
      pageSize: 10,
    });
    assert.equal(rows.length, 0);
    // needed=5, maxScan=15, pageSize=10 => at most two pages
    assert.ok(calls <= 2);
  });

  it("caps unique ingredient queries and keeps already-expanded siblings if one query fails", async () => {
    const a = product({ canonical_id: 1002, scientific_name: "Bisoprolol Fumarate" });
    const b = product({ canonical_id: 1004, scientific_name: "Diclofenac Potassium", name_en: "Cataflam", name_ar: "كتافلام" });
    const c = product({ canonical_id: 1005, scientific_name: "Nifuroxazide", name_en: "Antinal", name_ar: "انتينال" });
    const queried = [];
    const fetcher = async ({ queries }) => {
      const equal = queries.find((query) => query.method === "equal" && query.attribute === "scientific_name");
      if (!equal) return [a, b, c];
      queried.push(equal.values[0]);
      if (equal.values[0] === "Diclofenac Potassium") throw new Error("transient");
      return [
        product({ canonical_id: 8001, name_en: "Sibling A", name_ar: "بديل أ", scientific_name: equal.values[0] }),
        product({ canonical_id: 8002, name_en: "Sibling B", name_ar: "بديل ب", scientific_name: equal.values[0] }),
      ];
    };
    const capped = await expandAlternativeCandidates({ medicines: "medicines" }, [a, b, c], {
      fetcher,
      queryLimit: 1,
      perIngredientLimit: 100,
    });
    assert.deepEqual(capped.ingredientNames, ["Bisoprolol Fumarate"]);
    assert.equal(capped.queries, 1);

    queried.length = 0;
    const resilient = await expandAlternativeCandidates({ medicines: "medicines" }, [a, b, c], {
      fetcher,
      queryLimit: 80,
      perIngredientLimit: 100,
    });
    assert.deepEqual(queried, ["Bisoprolol Fumarate", "Diclofenac Potassium", "Nifuroxazide"]);
    assert.equal(resilient.catalog.some((row) => row.canonical_id === 8001), true);
    assert.equal(resilient.catalog.some((row) => row.canonical_id === 8002), true);
  });

  it("keeps product shells when every scientific_name query fails", async () => {
    const subject = product({ canonical_id: 1002 });
    const fetcher = async ({ queries }) => {
      const equal = queries.find((query) => query.method === "equal" && query.attribute === "scientific_name");
      if (equal) throw new Error("index unavailable");
      return [subject];
    };
    const dir = await mkdtemp(path.join(os.tmpdir(), "alternatives-expand-fail-"));
    try {
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: '<Route path="/medicines" component={X} />',
        fetchLive: true,
        fetcher,
      });
      assert.equal(result.products, 1);
      assert.equal(result.alternatives, 0);
      const productPage = await readFile(path.join(dir, "drug", "1002", "index.html"), "utf8");
      assert.match(productPage, /كونكور 5 مجم/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("seeds real scientific names via notEqual and ignores placeholder product-batch rows", async () => {
    const placeholder = product({
      canonical_id: 1001,
      name_en: "Placeholder tool",
      name_ar: "أداة",
      scientific_name: "Active Ingredient",
    });
    const seed = product({ canonical_id: 5200, name_en: "Later Concor", name_ar: "كونكور لاحق" });
    const earlier = product({ canonical_id: 4100, name_en: "Earlier biso", name_ar: "بيسو أسبق" });
    const peer = product({ canonical_id: 6100, name_en: "Peer biso", name_ar: "بيسو قرين" });
    const empty = product({ canonical_id: 1000, name_en: "Empty INN", name_ar: "فارغ", scientific_name: "" });
    let usedNotEqual = false;
    const queried = [];
    const fetcher = async ({ collection, queries }) => {
      if (collection !== "medicines") return [];
      const equal = queries.find((query) => query.method === "equal" && query.attribute === "scientific_name");
      const notEqual = queries.find((query) => query.method === "notEqual" && query.attribute === "scientific_name");
      const offset = queries.find((query) => query.method === "offset")?.values?.[0] || 0;
      const limit = queries.find((query) => query.method === "limit")?.values?.[0] || 100;
      if (equal) {
        queried.push(equal.values[0]);
        return [earlier, seed, peer].slice(offset, offset + limit);
      }
      if (notEqual) {
        usedNotEqual = true;
        assert.deepEqual(notEqual.values, [ACTIVE_INGREDIENT_PLACEHOLDER]);
        return [empty, seed].slice(offset, offset + limit);
      }
      // First-N product batch is still placeholder-heavy.
      return [placeholder, empty].slice(offset, offset + limit);
    };

    const seeds = await fetchAlternativeSeedRecords({ medicines: "medicines" }, { fetcher, maxScan: 100, pageSize: 100 });
    assert.equal(usedNotEqual, true);
    assert.deepEqual(seeds.records.map((row) => row.canonical_id), [5200]);

    const dir = await mkdtemp(path.join(os.tmpdir(), "alternatives-seed-"));
    try {
      queried.length = 0;
      const result = await prerenderPublicSeo({
        outputDirectory: dir,
        templateHtml: template,
        routerSource: '<Route path="/medicines" component={X} />',
        fetchLive: true,
        fetcher,
      });
      assert.equal(result.products, 2);
      assert.equal(result.alternatives, 1);
      assert.ok(result.appwriteReads >= 3);
      assert.deepEqual(queried, ["Bisoprolol Fumarate"]);
      const alternativesMap = await readFile(path.join(dir, "sitemaps", "alternatives.xml"), "utf8");
      assert.match(alternativesMap, /\/alternatives\/4100\//);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/5200\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/6100\/?</);
      assert.doesNotMatch(alternativesMap, /\/alternatives\/1001\/?</);
      const html = await readFile(path.join(dir, "alternatives", "4100", "index.html"), "utf8");
      assert.match(html, /بدائل بيسو أسبق ومثائله/);
      assert.doesNotMatch(html, /Offer/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("falls back to a bounded scan when scientific_name notEqual is rejected", async () => {
    const seed = product({ canonical_id: 1002 });
    const placeholder = product({ canonical_id: 1001, scientific_name: "Active Ingredient", name_en: "Tool", name_ar: "أداة" });
    const fetcher = async ({ queries }) => {
      const notEqual = queries.find((query) => query.method === "notEqual");
      if (notEqual) throw new Error("notEqual rejected");
      return [placeholder, seed];
    };
    const seeds = await fetchAlternativeSeedRecords({ medicines: "medicines" }, { fetcher, maxScan: 100 });
    assert.equal(seeds.usedNotEqual, false);
    assert.deepEqual(seeds.records.map((row) => row.canonical_id), [1002]);
  });
});
