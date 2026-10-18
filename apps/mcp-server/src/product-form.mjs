/**
 * Pure helpers (no network) that describe a catalog row well enough to compare like with like:
 * dosage form, route, strength and pack count, plus a normalized duplicate key.
 *
 * The catalog's `dosage_form` attribute is empty on every row today and `route` is set on about
 * 40% of rows with coarse values (ORAL.SOLID, INJECTION, ...), so the form is inferred from the
 * product name first ("... POWDER FOR I.V. INF. VIAL", "... 14 E.C.TABS."), then from `route`.
 */

/** Canonical dosage forms and the route group each implies when the name does not say more. */
export const FORMS = {
  tablet: "oral",
  capsule: "oral",
  effervescent: "oral",
  sachet: "oral",
  oral_powder: "oral",
  syrup: "oral",
  suspension: "oral",
  oral_solution: "oral",
  oral_drops: "oral",
  lozenge: "oral_mucosal",
  mouthwash: "oral_mucosal",
  oral_gel: "oral_mucosal",
  injection: "parenteral",
  infusion: "parenteral_iv",
  suppository: "rectal",
  enema: "rectal",
  vaginal: "vaginal",
  eye_drops: "ophthalmic",
  eye_ointment: "ophthalmic",
  ear_drops: "otic",
  nasal: "nasal",
  inhaler: "inhalation",
  cream: "topical",
  ointment: "topical",
  gel: "topical",
  lotion: "topical",
  topical_spray: "topical",
  topical_solution: "topical",
  patch: "transdermal",
  shampoo: "topical",
  soap: "topical",
  powder: "topical",
};

// Order matters: the first matching rule wins (injectables before "powder", eye before "drops").
const FORM_RULES = [
  [/\b(?:i\.?\s?v\.?|i\.?\s?m\.?|s\.?\s?c\.?)(?=[\s.,/)]|$)|\bvials?\b|\bamp(?:oule)?s?\b|\binj(?:ection)?\b|\binjectable\b|\bpre-?filled\b|\bsyringes?\b|\bpens?\b|\bcartridges?\b|\binfusion\b|\binf\b|حقن|امبول|فيال/, "injection"],
  [/\beye\b|\bophth?(?:almic)?\b|\bocular\b/, null], // decided below (drops vs ointment)
  [/\bear\b|\botic\b|\bauricular\b/, "ear_drops"],
  [/\bnasal\b|\bnose\b/, "nasal"],
  [/\binhaler\b|\binhal(?:ation)?\b|\bnebuli[sz]er\b|\brespules?\b|\bdiskus\b|\bturbuhaler\b|\bmetered\b|\bevohaler\b|\baerosol inh/, "inhaler"],
  [/\bvag(?:inal)?\b|\bovules?\b|\bpessar(?:y|ies)\b/, "vaginal"],
  [/\bsupp(?:ository|ositories|s)?\b/, "suppository"],
  [/\benema\b/, "enema"],
  [/\beff(?:ervescent|erv)?\b/, "effervescent"],
  [/\bsachets?\b|\bgranules?\b/, "sachet"],
  [/\bcaps?\b|\bcapsules?\b|\bcapsul\b|\bsoftgels?\b|كبسول/, "capsule"],
  [/\btabs?\b|\btablets?\b|\bcaplets?\b|\bf\.?\s?c\.?\s?tabs?\b|\bdragees?\b|\bpills?\b|اقراص|أقراص|قرص/, "tablet"],
  [/\blozenges?\b|\bpastilles?\b|\btroches?\b/, "lozenge"],
  [/\bmouth\s?wash\b|\bgargle\b|\bmouth\b|\boral gel\b|\bteething\b/, "mouthwash"],
  [/\bsyrup\b|\bsyr\b|\belixir\b|شراب/, "syrup"],
  [/\bsusp(?:ension)?\b/, "suspension"],
  [/\boral drops?\b|\bdrops?\b/, "oral_drops"],
  [/\boral sol(?:ution)?\b|\boral liquid\b/, "oral_solution"],
  [/\bpatch(?:es)?\b|\btransdermal\b/, "patch"],
  [/\bcream\b|\bcr\b|كريم/, "cream"],
  [/\boint(?:ment)?\b|\boint\.?/, "ointment"],
  [/\bgel\b|\bemulgel\b/, "gel"],
  [/\blotion\b|\bemulsion\b/, "lotion"],
  [/\bshampoo\b/, "shampoo"],
  [/\bsoap\b/, "soap"],
  [/\bspray\b/, "topical_spray"],
  [/\bpowder\b|\bpwd\b/, "oral_powder"],
  [/\bsol(?:ution)?\b|\blotion\b|\bpaint\b|\btincture\b/, "topical_solution"],
];

const ROUTE_FIELD = {
  "oral.solid": "oral",
  oral: "oral",
  "oral.liquid": "oral",
  eff: "oral",
  injection: "parenteral",
  topical: "topical",
  spray: null,
  eye: "ophthalmic",
  vaginal: "vaginal",
  mouth: "oral_mucosal",
  rectal: "rectal",
  ear: "otic",
  soap: "topical",
};
const ROUTE_FIELD_FORM = { "oral.solid": "tablet", "oral.liquid": "oral_solution", eff: "effervescent", injection: "injection", rectal: "suppository", soap: "soap" };

function nameText(row) {
  return String(row?.name_en || "").toLowerCase().replace(/\s+/g, " ");
}

/**
 * { form, route, source } for a row. form is a FORMS key or null; route is a route group
 * (oral, parenteral_iv, parenteral_im, parenteral_sc, parenteral, topical, ophthalmic, ...) or null.
 * source: "catalog" (dosage_form attribute), "name" (parsed from name_en), "route" (route attribute), or null.
 */
export function inferForm(row) {
  const name = nameText(row);
  const routeRaw = String(row?.route || "").trim().toLowerCase();
  let form = null;
  let source = null;
  const declared = normalizeFormInput(row?.dosage_form);
  if (declared?.form) {
    form = declared.form;
    source = "catalog";
  }
  if (!form) {
    for (const [re, f] of FORM_RULES) {
      if (!re.test(name)) continue;
      if (f === null) form = /\boint/.test(name) || /\bgel\b/.test(name) ? "eye_ointment" : "eye_drops";
      else form = f;
      source = "name";
      break;
    }
  }
  if (form === "injection" && /\binfusion\b|\binf\b/.test(name) && !/\bvials?\b|\bamp/.test(name)) form = "infusion";
  if (form === "oral_powder" && routeRaw === "topical") form = "powder";
  if (form === "topical_solution" && /^oral/.test(routeRaw)) form = "oral_solution";
  if (form === "oral_drops" && routeRaw === "eye") form = "eye_drops";
  if (form === "oral_drops" && routeRaw === "ear") form = "ear_drops";
  if (form === "topical_spray" && /\bthroat\b|\boral\b|\bmouth\b/.test(name)) form = "mouthwash";
  if (!form && ROUTE_FIELD_FORM[routeRaw]) {
    form = ROUTE_FIELD_FORM[routeRaw];
    source = "route";
  }

  let route = form ? FORMS[form] : null;
  if (form === "injection" || form === "infusion") {
    if (/\bi\.?\s?v\.?(?=[\s.,/)]|$)|\bintravenous\b|\binfusion\b|\binf\b/.test(name)) route = "parenteral_iv";
    else if (/\bi\.?\s?m\.?(?=[\s.,/)]|$)|\bintramuscular\b/.test(name)) route = "parenteral_im";
    else if (/\bs\.?\s?c\.?(?=[\s.,/)]|$)|\bsubcut|\bpens?\b/.test(name)) route = "parenteral_sc";
  }
  if (!route && Object.hasOwn(ROUTE_FIELD, routeRaw)) route = ROUTE_FIELD[routeRaw];
  return { form, route, source };
}

const MASS = { mg: 1, gm: 1000, g: 1000, gram: 1000, grams: 1000, mcg: 0.001, "µg": 0.001, ug: 0.001 };
const fmtNum = (n) => String(Number(n.toFixed(4)));

/** One amount ("40 MG", "1 GM", "100,000 IU", "2%") -> canonical text ("40mg", "1000mg", "100000iu", "2%"). */
function canonAmount(num, unit) {
  const n = Number(String(num).replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const u = unit.toLowerCase().replace(/\./g, "");
  if (MASS[u] != null) return `${fmtNum(n * MASS[u])}mg`;
  if (u === "iu" || u === "u" || u === "unit" || u === "units") return `${fmtNum(n)}iu`;
  if (u === "%") return `${fmtNum(n)}%`;
  return null;
}

const AMOUNT = String.raw`(\d+(?:[.,]\d+)*)\s*(mg|mcg|µg|ug|gm|grams?|g|i\.?u\.?|units?|u|%)`;
const PER = String.raw`(?:\s*\/\s*(\d+(?:\.\d+)?)?\s*(ml|g|gm|dose|actuation|puff|tab|cap))?`;
const STRENGTH_RE = new RegExp(String.raw`(?<![\p{L}\d.])${AMOUNT}${PER}(?![\p{L}])`, "giu");
const PLUS_AMOUNT_RE = new RegExp(String.raw`^\s*[/+&]\s*${AMOUNT}${PER}(?![\p{L}])`, "iu");

/**
 * Normalized strength from a catalog text ("40mg", "1000mg", "150mg/5ml", "500mg/65mg"), or null.
 * Pack volumes ("120 ML", "15 ML") are not strengths and are ignored; "ml" only appears as a
 * concentration denominator.
 */
export function parseStrengthText(text) {
  const s = String(text || "").toLowerCase();
  const parts = [];
  STRENGTH_RE.lastIndex = 0;
  let m;
  while ((m = STRENGTH_RE.exec(s))) {
    const amt = canonAmount(m[1], m[2]);
    if (!amt) continue;
    let piece = amt;
    if (m[4]) {
      const denUnit = m[4] === "gm" ? "g" : m[4];
      piece += `/${m[3] && Number(m[3]) !== 1 ? fmtNum(Number(m[3])) : ""}${denUnit}`;
    }
    parts.push(piece);
    // "500MG/65MG", "250mg+125mg": combination amounts directly following the first one.
    let rest = s.slice(STRENGTH_RE.lastIndex);
    let p;
    while ((p = PLUS_AMOUNT_RE.exec(rest))) {
      const a2 = canonAmount(p[1], p[2]);
      if (!a2) break;
      parts.push(a2 + (p[4] ? `/${p[3] && Number(p[3]) !== 1 ? fmtNum(Number(p[3])) : ""}${p[4] === "gm" ? "g" : p[4]}` : ""));
      rest = rest.slice(p[0].length);
      STRENGTH_RE.lastIndex = s.length - rest.length;
    }
    break; // the first amount in a product name is its strength; later numbers are pack sizes
  }
  return parts.length ? parts.join("/") : null;
}

/**
 * Strength of a row, from name_en first (the `strength` attribute is often a pack volume such as
 * "120ml" or a stale parse), falling back to the attribute only when the name carries no number.
 */
export function parseStrength(row) {
  const fromName = parseStrengthText(row?.name_en);
  if (fromName) return fromName;
  if (/\d/.test(String(row?.name_en || ""))) return null;
  return parseStrengthText(row?.strength);
}

const PACK_RE = /(?<![\d./])(\d{1,3})\s*(?:x\s*)?(?:f\.?\s?c\.?\s?|e\.?\s?c\.?\s?|s\.?\s?c\.?\s?|sugar\s?c\.?\s?|chewable\s|scored\s|film[- ]coated\s|enteric[- ]coated\s|gastro[- ]resistant\s|del(?:ayed)?\.?\s?rel(?:ease)?\.?\s|m\.?r\.?\s|s\.?r\.?\s|e\.?r\.?\s|orodispersible\s|dispersible\s|eff(?:ervescent)?\.?\s|vaginal\s|rectal\s|adult\s|child\s|infant\s|soft\s|hard\s)*(tabs?|tablets?|caplets?|caps?|capsules?|sachets?|amps?|ampoules?|vials?|supp?s?|suppositor(?:y|ies)|lozenges?|pessar(?:y|ies)|ovules?|patch(?:es)?|pre-?filled|syringes?|pens?)\b/;

/** Units per pack ("14 TABS" -> 14), or null when the name does not say. */
export function parsePackCount(row) {
  const m = PACK_RE.exec(nameText(row));
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n <= 1000 ? n : null;
}

/** Active ingredients as a sorted, normalized set key: "PARACETAMOL(ACETAMINOPHEN)" -> "paracetamol". */
export function innKey(scientificName) {
  const raw = String(scientificName || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|gm|g|ml|iu|%)\b/g, " ");
  const parts = raw
    .split(/\s*(?:\+|\/|,|&|;|\band\b|\bwith\b)\s*/)
    .map((p) => p.replace(/[^a-z\u0600-\u06ff]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return [...new Set(parts)].sort().join("+");
}

/** Accepted values for compare_inn_prices `form`: canonical forms plus a few route-level groups. */
const FORM_ALIASES = {
  tab: "tablet", tabs: "tablet", tablet: "tablet", tablets: "tablet", caplet: "tablet", caplets: "tablet", "film-coated tablet": "tablet",
  cap: "capsule", caps: "capsule", capsule: "capsule", capsules: "capsule",
  eff: "effervescent", effervescent: "effervescent",
  sachet: "sachet", sachets: "sachet", granules: "sachet",
  syrup: "syrup", suspension: "suspension", susp: "suspension",
  "oral solution": "oral_solution", oral_solution: "oral_solution", "oral drops": "oral_drops", oral_drops: "oral_drops", drops: "oral_drops",
  injection: "injection", inj: "injection", vial: "injection", vials: "injection", ampoule: "injection", amp: "injection", injectable: "injection",
  infusion: "infusion",
  suppository: "suppository", supp: "suppository", suppositories: "suppository",
  cream: "cream", ointment: "ointment", gel: "gel", lotion: "lotion", spray: "topical_spray", patch: "patch",
  "eye drops": "eye_drops", eye_drops: "eye_drops", "eye ointment": "eye_ointment", "ear drops": "ear_drops", ear_drops: "ear_drops",
  nasal: "nasal", "nasal spray": "nasal", inhaler: "inhaler", vaginal: "vaginal", lozenge: "lozenge", mouthwash: "mouthwash",
};
const ROUTE_ALIASES = {
  oral: "oral", iv: "parenteral_iv", "i.v.": "parenteral_iv", intravenous: "parenteral_iv",
  im: "parenteral_im", "i.m.": "parenteral_im", intramuscular: "parenteral_im",
  sc: "parenteral_sc", subcutaneous: "parenteral_sc", parenteral: "parenteral", topical: "topical",
  ophthalmic: "ophthalmic", eye: "ophthalmic", rectal: "rectal", otic: "otic",
};
export const FORM_FILTER_VALUES = [...new Set([...Object.keys(FORMS), ...Object.keys(ROUTE_ALIASES), "iv", "im"])].sort();

/** User/catalog form text -> { form } or { route } filter, or null when unknown. */
export function normalizeFormInput(input) {
  const k = String(input ?? "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!k) return null;
  const under = k.replace(/ /g, "_");
  if (FORMS[under]) return { form: under };
  if (FORM_ALIASES[k]) return { form: FORM_ALIASES[k] };
  if (ROUTE_ALIASES[k]) return { route: ROUTE_ALIASES[k] };
  return null;
}

/** Does a described row satisfy a { form } / { route } filter? Parenteral matches iv/im/sc. */
export function matchesFormFilter(desc, filter) {
  if (!filter) return true;
  if (filter.form) return desc.form === filter.form || (filter.form === "injection" && desc.form === "infusion");
  if (filter.route === "parenteral") return String(desc.route || "").startsWith("parenteral");
  if (filter.route === "oral") return desc.route === "oral";
  return desc.route === filter.route;
}

/**
 * Routes compare equal when identical, or when one injectable is unspecified ("parenteral" vs
 * "parenteral_iv"), because many vial names do not say I.V./I.M.
 */
export function sameRoute(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return (a === "parenteral" && b.startsWith("parenteral")) || (b === "parenteral" && a.startsWith("parenteral"));
}

// ---- duplicates ----

/** Availability tags the catalog appends to otherwise identical names. */
const AVAILABILITY_TAGS = /\(\s*(?:n\s*\/\s*a(?:\s*yet)?|cancell?ed|not available|unavailable)\s*\)|[#$*]+/gi;

export function normalizeName(name) {
  return String(name || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(AVAILABILITY_TAGS, " ")
    .replace(/(\d)\s+(mg|mcg|gm|g|ml|iu|%)(?![\p{L}])/giu, "$1$2")
    .replace(/[^\p{L}\p{N}%]+/gu, " ")
    .replace(/\b(tablets?|tabs?)\b/g, "tab")
    .replace(/\b(capsules?|caps?)\b/g, "cap")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeManufacturer(m) {
  return String(m || "").toLowerCase().replace(/[^\p{L}\p{N}>]+/gu, " ").replace(/\s*>\s*/g, ">").replace(/\s+/g, " ").trim();
}

/** Normalized duplicate key: name + strength + form + manufacturer. */
export function duplicateKey(row) {
  const { form } = inferForm(row);
  return [normalizeName(row?.name_en), parseStrength(row) || "", form || "", normalizeManufacturer(row?.manufacturer)].join("|");
}

const FILLED = (v) => v != null && v !== "" && !(typeof v === "number" && Number.isNaN(v));
const COMPLETENESS_FIELDS = ["name_en", "name_ar", "scientific_name", "manufacturer", "strength", "barcode", "category", "drug_class", "current_price_egp", "route", "image_url"];

/** Higher is better: visible, priced, available (no "(N/A)" tag), most fields filled, then most recently updated. */
function rowQuality(row) {
  const visible = row?.is_hidden === true || row?.merged_into_id || row?.lifecycle_status === "archived" ? 0 : 1;
  const priced = FILLED(row?.current_price_egp) && Number(row.current_price_egp) > 0 ? 1 : 0;
  // "(N/A)" / "(CANCELLED)" in the name marks a pack the market no longer has; prefer the available one.
  const available = /\(\s*(?:n\s*\/\s*a|cancell?ed|not available|unavailable)/i.test(String(row?.name_en || "")) ? 0 : 1;
  const filled = COMPLETENESS_FIELDS.reduce((n, f) => n + (FILLED(row?.[f]) ? 1 : 0), 0);
  const updated = Date.parse(row?.updated_at || row?.$updatedAt || "") || 0;
  return [visible, priced, available, filled, updated];
}

export function compareQuality(a, b) {
  const qa = rowQuality(a);
  const qb = rowQuality(b);
  for (let i = 0; i < qa.length; i++) if (qa[i] !== qb[i]) return qb[i] - qa[i];
  return Number(a?.canonical_id ?? 0) - Number(b?.canonical_id ?? 0);
}

/**
 * Collapse duplicate rows (same duplicateKey) in a result list. The kept row is the best by
 * compareQuality, placed at the position of the group's first occurrence, so ranking is preserved.
 * Each kept row with siblings gets `duplicates: [{ canonical_id, current_price_egp }]`.
 * Returns { rows, collapsed } where collapsed is the number of rows removed.
 */
export function dedupeRows(rows) {
  const groups = new Map();
  const order = [];
  for (const row of rows || []) {
    const k = duplicateKey(row);
    if (!groups.has(k)) {
      groups.set(k, []);
      order.push(k);
    }
    groups.get(k).push(row);
  }
  let collapsed = 0;
  const out = order.map((k) => {
    const g = groups.get(k);
    if (g.length === 1) return g[0];
    collapsed += g.length - 1;
    const sorted = [...g].sort(compareQuality);
    const keep = sorted[0];
    return {
      ...keep,
      duplicates: sorted.slice(1).map((r) => ({ canonical_id: r.canonical_id, current_price_egp: r.current_price_egp ?? null })),
    };
  });
  return { rows: out, collapsed };
}
