// MedS Hub price checker: the page's own logic, and the functions the site actions wrap.
// Data comes from ./catalog-index.json, which is built from the signed MedS Hub catalogue
// distribution (see scripts/build-agent-index.mjs in the MedS Hub repository).
//
// Nothing here invents a value. Every result carries the catalogue version and date it
// came from, whether the record is backed by a verified dataset, and what the catalogue
// does not record (pack size, an official Authority price).

const INDEX_URL = "./catalog-index.json";

/**
 * The key two records must share to count as carrying the same recorded ingredient
 * combination: case, spacing and punctuation around "+" are ignored, the order of the
 * ingredients is not. It never changes what is displayed.
 */
export function ingredientKey(text) {
  const parts = String(text ?? "")
    .toLowerCase()
    // Paracetamol and acetaminophen are the same molecule; the catalogue spells it both ways.
    .replace(/\(acetaminophen\)/g, "")
    .replace(/\bacetaminophen\b/g, "paracetamol")
    .split(/[+;,/|]/)
    .map(part => part.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  return [...new Set(parts)].sort().join("+");
}

/** Arabic and Latin normalisation for search only. It never changes what is displayed. */
export function normalize(text) {
  let s = String(text ?? "").toLowerCase().trim();
  s = s.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
  s = s.replace(/[\u0640\u064B-\u0652\u0670]/g, "");
  s = s.replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627");
  s = s.replace(/\u0649/g, "\u064A").replace(/\u0629/g, "\u0647");
  s = s.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  return s.replace(/\s+/g, " ");
}

export class App {
  /** The page object: one place for the data, shared by the page and the site actions. */
  static page = {
    index: null,
    loading: null,
    prepared: null,

    /** Load the agent index once. */
    async load() {
      if (App.page.index) return App.page.index;
      if (!App.page.loading) {
        App.page.loading = fetch(INDEX_URL, { cache: "force-cache" })
          .then(r => {
            if (!r.ok) throw new Error(`catalog index: HTTP ${r.status}`);
            return r.json();
          })
          .then(data => {
            App.page.index = data;
            return data;
          })
          .catch(error => {
            App.page.loading = null;
            throw error;
          });
      }
      return App.page.loading;
    },

    /** Search keys, built once after the index loads. */
    prepare() {
      if (App.page.prepared) return App.page.prepared;
      const data = App.page.index;
      if (!data) throw new Error("catalog index is not loaded");
      const rows = data.rows.map((r, i) => ({
        i,
        id: r[0],
        en: r[1],
        ar: r[2],
        ingredient: r[3],
        manufacturer: r[4],
        strength: r[5],
        price: r[6],
        verified: r[7] === 1,
        type: data.productTypes[r[8]] || "",
        category: data.categories[r[9]] || "",
        toll: r[10] === 1,
        keyEn: normalize(r[1]),
        keyAr: normalize(r[2]),
        keyIng: normalize(r[3]),
        ingKey: ingredientKey(r[3]),
        keyMfr: normalize(r[4]),
      }));
      App.page.prepared = rows;
      return rows;
    },

    /** The catalogue facts every answer is stamped with. */
    provenance() {
      const c = App.page.index.catalogue;
      return {
        source: "MedS Hub catalogue, signed distribution",
        catalogue_version: c.version,
        data_as_of: c.dataAsOf,
        published_at: c.publishedAt,
        signature: `${c.signature.alg} key ${c.signature.kid}`,
        snapshot_sha256: c.snapshotSha256,
        price_basis: "indicative catalogue price, not an official Authority price",
        authority_price: "not recorded in this catalogue",
        pack_size: "not recorded in this catalogue",
        currency: "EGP",
      };
    },

    /** One row as the agent and the page both see it. */
    shape(row) {
      return {
        canonical_id: row.id,
        name_en: row.en,
        name_ar: row.ar,
        ingredient: row.ingredient || null,
        manufacturer: row.manufacturer || null,
        strength: row.strength || null,
        price_egp: row.price || null,
        product_type: row.type || null,
        category: row.category || null,
        verified_dataset: row.verified,
        medcare_toll: row.toll,
        catalogue_link: `https://medshub.tech/medicines/${row.id}`,
      };
    },

    /** Score one row against a normalised query. */
    score(row, q) {
      let best = 0;
      const hit = (key, weights) => {
        if (!key) return 0;
        if (key === q) return weights[0];
        if (key.startsWith(q)) return weights[1];
        if (key.includes(` ${q}`)) return weights[2];
        if (key.includes(q)) return weights[3];
        return 0;
      };
      best = Math.max(best, hit(row.keyEn, [100, 90, 80, 60]));
      best = Math.max(best, hit(row.keyAr, [100, 90, 80, 70]));
      best = Math.max(best, hit(row.keyIng, [55, 50, 45, 40]));
      best = Math.max(best, hit(row.keyMfr, [30, 28, 26, 24]));
      return best;
    },

    /**
     * Search the catalogue by brand, Arabic name, ingredient or manufacturer.
     * Returns data only: the page decides what to show, and the agent gets the same facts.
     */
    search(query, limit = 8) {
      const q = normalize(query);
      if (!q) return { ok: false, reason: "Type a medicine name, an active ingredient, or a manufacturer." };
      if (q.length < 2) return { ok: false, reason: "Use at least two characters." };
      const max = Math.max(1, Math.min(Number(limit) || 8, 20));
      const rows = App.page.prepare();
      const hits = [];
      for (const row of rows) {
        const score = App.page.score(row, q);
        if (score > 0) hits.push({ score, row });
      }
      hits.sort((a, b) => b.score - a.score || (a.row.price || 0) - (b.row.price || 0));
      const results = hits.slice(0, max).map(h => App.page.shape(h.row));
      return {
        ok: true,
        query,
        total_matches: hits.length,
        returned: results.length,
        results,
        provenance: App.page.provenance(),
        note: "Prices are indicative catalogue values. Pack size and an official Authority price are not recorded in this catalogue.",
      };
    },

    /** One product by its catalogue id. */
    get(id) {
      const n = Number(id);
      const row = App.page.prepare().find(r => r.id === n);
      if (!row) return { ok: false, reason: `No catalogue record with id ${id}.` };
      return { ok: true, record: App.page.shape(row), provenance: App.page.provenance() };
    },

    /** Other products with the same recorded active ingredient, cheapest first. */
    alternatives(id, limit = 6) {
      const n = Number(id);
      const rows = App.page.prepare();
      const subject = rows.find(r => r.id === n);
      if (!subject) return { ok: false, reason: `No catalogue record with id ${id}.` };
      if (!subject.ingredient) {
        return {
          ok: false,
          reason: "This record has no active ingredient recorded, so no equivalent can be matched honestly.",
          record: App.page.shape(subject),
          provenance: App.page.provenance(),
        };
      }
      const key = subject.ingKey;
      const max = Math.max(1, Math.min(Number(limit) || 6, 15));
      const same = rows
        .filter(r => r.id !== subject.id && r.ingKey && r.ingKey === key)
        .sort((a, b) => (a.price || 0) - (b.price || 0));
      const results = same.slice(0, max).map(r => ({
        ...App.page.shape(r),
        price_difference_egp: subject.price && r.price ? r.price - subject.price : null,
      }));
      return {
        ok: true,
        subject: App.page.shape(subject),
        matched_on: subject.ingredient,
        total_matches: same.length,
        returned: results.length,
        results,
        provenance: App.page.provenance(),
        note: (same.length === 0
          ? "No other record in this catalogue carries the same recorded active ingredient. "
          : "Same recorded active ingredient only. Strength and form were not compared. ") +
          "Pack size is not recorded in this catalogue.",
      };
    },

    /** What the catalogue is, how complete it is, and what it does not record. */
    status() {
      const data = App.page.index;
      const c = data.coverage;
      return {
        ok: true,
        catalogue: App.page.provenance(),
        coverage: {
          rows: c.rows,
          with_price: c.withPrice,
          verified_dataset: c.verifiedDataset,
          without_ingredient: c.withoutIngredient,
          without_strength: c.withoutStrength,
          without_manufacturer: c.withoutManufacturer,
          without_arabic_name: c.withoutArabicName,
          medcare_toll: c.medcareToll,
        },
        product_types: data.productTypes,
        limits: [
          "Pack size is not recorded, so a price cannot be compared per tablet or per box.",
          "There is no official Authority price field: every price is indicative.",
          "An active ingredient is recorded on only part of the catalogue, so equivalents cannot always be found.",
          "Some records are cosmetics or fragrances, not medicines; the record's product type says which.",
        ],
      };
    },
  };
}
