import { searchMedicines, getMedicine, listSameInn, invalidParams, DISCLAIMER_EN, DISCLAIMER_AR } from "./catalog.mjs";
import {
  inferForm,
  parseStrength,
  parsePackCount,
  innKey,
  dedupeRows,
  normalizeFormInput,
  matchesFormFilter,
  sameRoute,
  FORM_FILTER_VALUES,
} from "./product-form.mjs";

export const PRICE_TRACK_DISCLAIMER_EN =
  "These are Medicine Support Hub catalog snapshots for the same scientific name. They are not live competitor pharmacy shelf prices and packs may differ.";
export const PRICE_TRACK_DISCLAIMER_AR =
  "هذه لقطات من كتالوج منصة دعم الدواء لنفس الاسم العلمي. ليست أسعار رف صيدليات منافسة، وقد تختلف العبوات.";

export function listPriceSources() {
  return {
    sources: [
      {
        id: "hub_catalog",
        name: "Medicine Support Hub catalog",
        live: true,
        license: "platform snapshot",
        note: "current_price_egp on the matched product",
      },
      {
        id: "inn_alternatives",
        name: "Same-INN brands in the hub catalog",
        live: true,
        license: "platform snapshot",
        note: "other manufacturers of the same scientific_name",
      },
    ],
    not_tracked_yet: [
      "Chefaa / Vezeeta / Dawaagate retail pages",
      "Pharmacy POS feeds",
      "EDA circular PDFs until a licensed dump is imported",
    ],
    how_to_add_external_snapshots:
      "Add dated rows to apps/mcp-server/src/data/price-observations.json with source, license, url, observed_at. Do not scrape sites that forbid it.",
    disclaimer_en: PRICE_TRACK_DISCLAIMER_EN,
    disclaimer_ar: PRICE_TRACK_DISCLAIMER_AR,
  };
}

function shape(row) {
  const d = inferForm(row);
  return { form: d.form, route: d.route, strength: parseStrength(row), pack_count: parsePackCount(row) };
}

function describeRow(row, selectedId) {
  const sh = shape(row);
  const price = row.current_price_egp ?? null;
  return {
    canonical_id: row.canonical_id,
    name_en: row.name_en,
    name_ar: row.name_ar,
    manufacturer: row.manufacturer,
    strength: sh.strength || null,
    ...(row.strength && row.strength !== sh.strength ? { catalog_strength: row.strength } : {}),
    dosage_form: sh.form || "",
    route: sh.route || "",
    pack_count: sh.pack_count,
    current_price_egp: price,
    unit_price_egp: price != null && sh.pack_count ? Number((price / sh.pack_count).toFixed(2)) : null,
    is_query_match: String(row.canonical_id) === String(selectedId),
    ...(row.duplicates?.length ? { duplicates: row.duplicates } : {}),
    url: row.url,
  };
}

// Per-unit price first (rows whose pack count is in the name), then pack price; unpriced rows last.
const sortKey = (r) => (r.unit_price_egp != null ? [0, r.unit_price_egp] : r.current_price_egp != null ? [1, r.current_price_egp] : [2, 0]);
const byPrice = (a, b) => {
  const ka = sortKey(a);
  const kb = sortKey(b);
  return ka[0] - kb[0] || ka[1] - kb[1] || Number(a.canonical_id) - Number(b.canonical_id);
};

function priceStats(rows) {
  const prices = rows.map((r) => r.current_price_egp).filter((p) => p != null);
  const units = rows.map((r) => r.unit_price_egp).filter((p) => p != null);
  const min = prices.length ? Math.min(...prices) : null;
  const max = prices.length ? Math.max(...prices) : null;
  return {
    priced_count: prices.length,
    min_egp: min,
    max_egp: max,
    spread_egp: min != null && max != null ? Number((max - min).toFixed(2)) : null,
    min_unit_egp: units.length ? Math.min(...units) : null,
    max_unit_egp: units.length ? Math.max(...units) : null,
  };
}

const groupKey = (r) => [r.dosage_form || "unknown", r.route || "unknown", r.strength || "unknown"].join("|");

/**
 * Same-INN catalog price comparison, like for like.
 *
 * Peers must have the same active-ingredient set (innKey: "PARACETAMOL(ACETAMINOPHEN)" and
 * "Paracetamol" match, "paracetamol + caffeine" does not), then the SAME dosage form, route
 * (I.V. vs I.M. vs oral) and, when it can be parsed, the same strength as the selected product.
 * Only those rows feed min / max / spread. Rows in other forms or strengths are summarised in
 * `other_groups` (never mixed into the stats). `form` overrides the comparison form
 * (e.g. "injection" or "iv" for pantoprazole vials); duplicate catalog rows are collapsed.
 */
export async function compareInnPrices({ query, canonical_id, limit = 8, form } = {}) {
  const formFilter = form != null && String(form).trim() !== "" ? normalizeFormInput(form) : null;
  if (form != null && String(form).trim() !== "" && !formFilter) {
    throw invalidParams(`Unknown form "${form}". Use one of: ${FORM_FILTER_VALUES.join(", ")}`);
  }
  let product = null;
  if (canonical_id) product = await getMedicine(canonical_id);
  if (!product && query) {
    const hits = await searchMedicines(query, 5);
    // A form filter also steers which product is selected ("pantoprazole" + form "iv" -> a vial).
    product = (formFilter && hits.find((h) => matchesFormFilter(inferForm(h), formFilter))) || hits[0] || null;
  }
  if (!product) {
    return {
      found: false,
      query: query || String(canonical_id || ""),
      alternatives: [],
      disclaimer_en: PRICE_TRACK_DISCLAIMER_EN,
      disclaimer_ar: PRICE_TRACK_DISCLAIMER_AR,
      catalog_disclaimer_en: DISCLAIMER_EN,
      catalog_disclaimer_ar: DISCLAIMER_AR,
    };
  }

  const cap = Math.min(Math.max(Number(limit) || 8, 1), 20);
  const inn = product.scientific_name;
  const key = innKey(inn);
  const sel = shape(product);
  const selectedMatchesFilter = !formFilter || matchesFormFilter(sel, formFilter);
  // Basis: the selected product's form / route / strength. When `form` asks for a form the selected
  // product is not in, compare that form instead, with every strength listed in strength_groups.
  const basis = selectedMatchesFilter
    ? { dosage_form: sel.form, route: sel.route, strength: sel.strength, filter: null }
    : { dosage_form: formFilter.form || null, route: formFilter.route || null, strength: null, filter: formFilter };
  let peerRows = [];
  let truncated = false;
  if (inn) {
    const res = await listSameInn(inn, { strength: basis.strength });
    peerRows = res.rows;
    truncated = res.truncated;
    // Spelling variants of the INN ("PANTOPRAZOLE 40 MG"): fall back to the full-text INN search.
    if (peerRows.length < 2) peerRows = [...peerRows, ...(await searchMedicines(inn, cap))];
  }
  const seen = new Set();
  const sameInn = [product, ...peerRows].filter((row) => {
    const id = String(row.canonical_id);
    if (seen.has(id)) return false;
    seen.add(id);
    return !key || innKey(row.scientific_name) === key;
  });
  const { rows: deduped, collapsed } = dedupeRows(sameInn);
  const described = deduped.map((r) => describeRow(r, product.canonical_id));

  const like = (r) => {
    if (basis.filter) return matchesFormFilter({ form: r.dosage_form, route: r.route }, basis.filter);
    if ((r.dosage_form || null) !== (basis.dosage_form || null)) return false;
    if (!(sameRoute(r.route || null, basis.route || null) || (!r.route && !basis.route))) return false;
    return basis.strength ? r.strength === basis.strength : true;
  };
  const likeRows = described.filter(like).sort(byPrice);
  const others = described.filter((r) => !like(r));

  // Without a fixed strength (form filter switched form, or strength unparsed) group by strength.
  const groups = new Map();
  for (const r of basis.strength ? [] : likeRows) {
    const k = groupKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const otherGroups = new Map();
  for (const r of others) {
    const k = groupKey(r);
    if (!otherGroups.has(k)) otherGroups.set(k, []);
    otherGroups.get(k).push(r);
  }
  const summarize = (map) =>
    [...map.values()]
      .map((g) => ({
        dosage_form: g[0].dosage_form || null,
        route: g[0].route || null,
        strength: g[0].strength || null,
        count: g.length,
        ...priceStats(g),
        examples: g.sort(byPrice).slice(0, 3).map((r) => ({ canonical_id: r.canonical_id, name_en: r.name_en, current_price_egp: r.current_price_egp })),
      }))
      .sort((a, b) => b.count - a.count);

  const stats = priceStats(likeRows);
  const selectedRow = described.find((r) => r.is_query_match) || describeRow(product, product.canonical_id);
  const inBasis = likeRows.some((r) => r.is_query_match);
  // Keep the selected product visible even when it falls outside the first `cap` rows.
  let alternatives = likeRows.slice(0, cap);
  if (inBasis && !alternatives.some((r) => r.is_query_match)) alternatives = [...alternatives.slice(0, cap - 1), selectedRow];
  const self = inBasis ? product.current_price_egp : null;
  const mixedStrengths = !basis.strength && groups.size > 1;

  return {
    found: true,
    query: query || String(canonical_id),
    scientific_name: inn,
    form_filter: formFilter ? formFilter.form || formFilter.route : null,
    comparison_basis: {
      dosage_form: basis.dosage_form,
      route: basis.route,
      strength: basis.strength,
      strength_matched: Boolean(basis.strength),
      note: basis.strength
        ? "Only the same scientific name, dosage form, route and strength are compared. Pack sizes may still differ; unit_price_egp is per tablet/capsule/sachet/ampoule when the pack count is in the name."
        : "Strength could not be fixed for this comparison; rows are the same scientific name, form and route, grouped by strength in strength_groups. Compare within one strength group only.",
    },
    selected: {
      canonical_id: product.canonical_id,
      name_en: product.name_en,
      name_ar: product.name_ar,
      manufacturer: product.manufacturer,
      strength: selectedRow.strength,
      dosage_form: selectedRow.dosage_form,
      route: selectedRow.route,
      pack_count: selectedRow.pack_count,
      current_price_egp: product.current_price_egp,
      unit_price_egp: selectedRow.unit_price_egp,
      in_comparison: inBasis,
    },
    alternative_count: likeRows.length,
    ...stats,
    vs_cheapest_egp: self != null && stats.min_egp != null && !mixedStrengths ? Number((self - stats.min_egp).toFixed(2)) : null,
    vs_cheapest_unit_egp:
      inBasis && selectedRow.unit_price_egp != null && stats.min_unit_egp != null && !mixedStrengths
        ? Number((selectedRow.unit_price_egp - stats.min_unit_egp).toFixed(2))
        : null,
    ...(mixedStrengths ? { strength_groups: summarize(groups) } : {}),
    alternatives,
    other_groups: summarize(otherGroups),
    duplicates_collapsed: collapsed,
    peer_rows_scanned: peerRows.length,
    peer_scan_truncated: truncated,
    disclaimer_en: PRICE_TRACK_DISCLAIMER_EN,
    disclaimer_ar: PRICE_TRACK_DISCLAIMER_AR,
    catalog_disclaimer_en: DISCLAIMER_EN,
    catalog_disclaimer_ar: DISCLAIMER_AR,
  };
}
