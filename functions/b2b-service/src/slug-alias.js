/**
 * Company slug alias resolution (server side, authoritative).
 *
 * Problem: a company page can be reached with a slug that is not the profile's canonical
 * `industry_company_profiles.company_slug`:
 *   - a directory slug with a hash suffix:   "eva-pharma-1a2b3c4"   -> "eva-pharma"
 *   - the compact SEO route slug:            "evapharma"            -> "eva-pharma"
 *   - an admin-approved alias override:      company_directory_overrides (override_kind "alias")
 *
 * Where hashed slugs come from (see apps/web/src/lib/seo-entities.ts): `seoEntitySlug(name)` is
 * `<name lower-cased, non letters/numbers -> "-">-<FNV-1a(name) in base 36, first 7 chars>`. The same
 * function is mirrored here (shortHash/seoEntitySlug) so a hashed slug can be VERIFIED against a
 * profile's display name instead of guessed. apps/web/src/lib/b2b/company-slug-alias.test.ts checks
 * that this file and the browser copy (apps/web/src/lib/b2b/company-slug-alias.ts) agree.
 *
 * Safety rules (a wrong match would send an order, and team read access, to a different company):
 *   1. An exact canonical slug always wins and is never re-mapped.
 *   2. Tiers are tried in order: admin override, hash-verified, key match. A tier with MORE THAN ONE
 *      distinct matching profile is a collision: resolution stops and returns "no company".
 *   3. A hash suffix is only recognised for key matching when it is 6-7 characters of [a-z0-9] and
 *      contains a digit (so words such as "company" or "pharmacy" are never stripped). Two different hash
 *      suffixes on the two sides never match each other. A slug that is EXACTLY seoEntitySlug(display name)
 *      is verified without these limits (letters-only and short hashes included).
 *      Stripping an unverified suffix is a heuristic (a code such as "branch1" looks the same); the
 *      owner can switch it off with B2B_SLUG_ALIAS_STEM_MATCH=false, which keeps overrides, hash-verified
 *      and hyphen/compact (no hash) matching.
 *   4. Keys shorter than 3 characters never match.
 *   5. No substring/prefix/"includes" matching, so "soulpharmacy" is not "soul-pharma".
 *   6. Anything uncertain resolves to "no company": the order is then recorded as unverified and goes
 *      to the MedS Hub admin only. There is no fallback company.
 * The caller (browser) mapping is never trusted: this module re-derives everything from Appwrite rows.
 */
import { safeSlug } from "./access.js";

export const MIN_KEY_LENGTH = 3;
/** seoEntitySlug never emits more than 7 hash characters (a 32-bit value in base 36). */
const HASH_SUFFIX = /^(.+)-([a-z0-9]{6,7})$/;
/** Profiles read by prefix (capped). A full page means the prefix was too broad to be sure: fail safe. */
export const PREFIX_LIMIT = 25;
export const OVERRIDE_LIMIT = 5;

/** FNV-1a 32-bit, base 36, first 7 chars. Identical to seoEntitySlug's shortHash in apps/web. */
export function shortHash(value) {
  let hash = 2166136261;
  for (const character of String(value).normalize("NFKC")) {
    hash ^= character.codePointAt(0) || 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 7);
}

/** Identical to seoEntitySlug in apps/web/src/lib/seo-entities.ts. */
export function seoEntitySlug(value) {
  const base =
    String(value)
      .normalize("NFKD")
      .replace(/\p{Mark}+/gu, "")
      .toLowerCase()
      .replace(/[’']/g, "")
      .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 82) || "entity";
  return `${base}-${shortHash(value)}`;
}

/** Lower-case letters and digits only: "Eva-Pharma" and "evapharma" share a key. */
export function slugKey(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** { stem, suffix } when the slug ends in a hash-looking token, else null. */
export function splitHashSuffix(value) {
  const slug = String(value || "").trim().toLowerCase();
  const match = HASH_SUFFIX.exec(slug);
  if (!match || !/\d/.test(match[2]) || slugKey(match[1]).length < MIN_KEY_LENGTH) return null;
  return { stem: match[1], suffix: match[2] };
}

/** Names a profile could have been hashed from (the hash is case sensitive). */
function nameVariants(profile) {
  const name = String(profile?.display_name || "").replace(/\s+/g, " ").trim();
  return name ? [...new Set([name, name.toUpperCase(), name.toLowerCase()])] : [];
}

/** True when `requested` is exactly seoEntitySlug() of one of the profile's names. */
export function hashVerifies(requested, profile) {
  const slug = String(requested || "").toLowerCase();
  return nameVariants(profile).some((name) => seoEntitySlug(name) === slug);
}

/** Same stem (ignoring case/hyphens) with at most one side hashed, or the same hash on both. */
export function keyMatches(requested, canonical, { stemMatch = true } = {}) {
  const a = splitHashSuffix(requested);
  const b = splitHashSuffix(canonical);
  if (!stemMatch && (a || b)) return false; // heuristic suffix stripping switched off
  if (a && b && a.suffix !== b.suffix) return false; // two different hashes = two different source names
  const left = slugKey(a ? a.stem : requested);
  const right = slugKey(b ? b.stem : canonical);
  return left.length >= MIN_KEY_LENGTH && left === right;
}

/**
 * The first 3 letters/digits of a key can sit in a slug with hyphens after the 1st and/or 2nd character
 * ("al-noor", "e-l-nasr"), so a startsWith read covers every hyphen placement (one OR query).
 */
export function prefixVariants(key3) {
  if (key3.length !== MIN_KEY_LENGTH) return [];
  const [a, b, c] = key3;
  return [`${a}${b}${c}`, `${a}-${b}${c}`, `${a}${b}-${c}`, `${a}-${b}-${c}`];
}

/** Slugs worth an exact (indexed) read, and the prefix variants for the capped fallback read. */
export function lookupPlan(requested) {
  const slug = safeSlug(requested);
  if (!slug) return null;
  const split = splitHashSuffix(slug);
  const stem = split ? safeSlug(split.stem) : "";
  const exact = [...new Set([slug, stem].filter(Boolean))];
  const key = slugKey(split ? split.stem : slug);
  const prefixes = key.length >= MIN_KEY_LENGTH ? prefixVariants(key.slice(0, MIN_KEY_LENGTH)) : [];
  return { slug, exact, prefixes };
}

const distinct = (rows) => {
  const seen = new Map();
  for (const row of rows) {
    const id = row?.$id || safeSlug(row?.company_slug);
    if (id && !seen.has(id)) seen.set(id, row);
  }
  return [...seen.values()];
};

/**
 * Pure decision over already-read profile rows (no I/O).
 * Returns { profile, via } where via is "exact" | "hash" | "key", or
 * { profile: null, via: "none" | "ambiguous" }.
 */
export function pickProfile(requested, rows, options = {}) {
  const slug = safeSlug(requested);
  if (!slug) return { profile: null, via: "none" };
  const profiles = distinct((rows || []).filter((row) => row && safeSlug(row.company_slug)));

  const exact = profiles.find((row) => safeSlug(row.company_slug) === slug);
  if (exact) return { profile: exact, via: "exact" };

  const tiers = [
    ["hash", (row) => hashVerifies(slug, row)],
    ["key", (row) => keyMatches(slug, safeSlug(row.company_slug), options)],
  ];
  for (const [via, test] of tiers) {
    const hits = profiles.filter(test);
    if (hits.length === 1) return { profile: hits[0], via };
    if (hits.length > 1) return { profile: null, via: "ambiguous" };
  }
  return { profile: null, via: "none" };
}

/**
 * Resolve a requested slug to a company profile using capped Appwrite reads.
 *   1. exact + hash-stem candidates (equal on the unique company_slug index); an exact slug ends here
 *   2. admin-approved alias override (company_directory_overrides), single hop, target profile must exist
 *   3. a capped prefix read (startsWith on the same index) for hash/key matching, always over the whole
 *      page so a sibling sharing the key is seen as a collision
 * Returns { slug, profile, via, requested, slugs } where `slugs` are the slugs that denote this company
 * for portfolio reads: the canonical slug first, then the requested alias when it was matched.
 */
export async function resolveCompany(store, requested, options = {}) {
  const plan = lookupPlan(requested);
  const none = { slug: plan?.slug || "", profile: null, via: "none", requested: plan?.slug || "", slugs: plan ? [plan.slug] : [] };
  if (!plan) return none;

  const rows = await store.listCompaniesBySlugs(plan.exact);
  const first = pickProfile(plan.slug, rows, options);
  if (first.via === "exact") return resolved(first, plan);

  if (typeof store.listDirectoryAliasOverrides === "function") {
    const override = await aliasOverrideTarget(store, plan.slug);
    if (override.state === "blocked") return { ...none, via: "override_conflict" }; // an admin alias exists but is unusable: never guess around it
    if (override.state === "ok") {
      const row = rows.find((r) => safeSlug(r.company_slug) === override.target) || (await store.getCompanyBySlug(override.target));
      if (row && safeSlug(row.company_slug) === override.target) return resolved({ profile: row, via: "override" }, plan);
      return { ...none, via: "override_dangling" }; // alias points at a profile that does not exist (yet)
    }
  }

  // Hash / key matching always looks at the whole prefix page, so a sibling that shares the key is seen
  // (a collision) instead of the first hit winning. Without a prefix (key < 3 chars) there is nothing to match.
  let picked = { profile: null, via: "none" };
  if (plan.prefixes.length) {
    const page = await store.listCompaniesByPrefix(plan.prefixes, PREFIX_LIMIT);
    // A full page may hide siblings behind the cap: treat as no match rather than guess.
    if (page.length < PREFIX_LIMIT) picked = pickProfile(plan.slug, distinct([...rows, ...page]), options);
  }
  return picked.profile ? resolved(picked, plan) : { ...none, via: picked.via };
}

function resolved(picked, plan) {
  const canonical = safeSlug(picked.profile.company_slug);
  return { slug: canonical, profile: picked.profile, via: picked.via, requested: plan.slug, slugs: [...new Set([canonical, plan.slug])] };
}

/**
 * Admin-approved single-hop alias: company_directory_overrides row { company_slug, canonical_slug, override_kind: "alias" }.
 * state "none": no alias override for this slug (a missing collection, HTTP 404, counts as none; other read errors propagate);
 * "ok": exactly one target; "blocked": conflicting targets or a full 5-row page (cannot be sure).
 */
async function aliasOverrideTarget(store, slug) {
  let rows;
  try {
    rows = await store.listDirectoryAliasOverrides([slug]);
  } catch (error) {
    if (error?.status === 404) return { state: "none", target: "" }; // collection not provisioned: no overrides
    throw error; // a transient/permission error must not silently skip an override that redirects this slug
  }
  // A full page may hide an alias row behind rows of other kinds: unusable.
  if ((rows || []).length >= OVERRIDE_LIMIT) return { state: "blocked", target: "" };
  const aliasRows = (rows || []).filter((row) => String(row?.override_kind || "") === "alias" && safeSlug(row.company_slug) === slug);
  if (!aliasRows.length) return { state: "none", target: "" };
  const targets = aliasRows.map((row) => safeSlug(row.canonical_slug));
  // Any malformed / self-referencing alias row, or two different targets, makes the alias unusable.
  if (targets.some((target) => !target || target === slug) || new Set(targets).size !== 1) return { state: "blocked", target: "" };
  return { state: "ok", target: targets[0] };
}

/**
 * Company for an order request. `slug` is what the browser says the company is; `pageSlug` (optional) is
 * the slug of the page the buyer was on. The browser may have mapped one to the other, so the server
 * resolves BOTH and only keeps the mapping when it reproduces it: when the page slug does not resolve to
 * the same profile (no match, ambiguous, or a different company) the request is treated as an
 * unmatched company (unverified, MedS Hub admin only) under the page slug.
 */
export async function resolveOrderCompany(store, slug, pageSlug = "", options = {}) {
  const company = await resolveCompany(store, slug, options);
  const page = safeSlug(pageSlug);
  if (!page || page === company.requested) return company;
  const viaPage = await resolveCompany(store, page, options);
  if (company.profile && viaPage.profile && viaPage.slug === company.slug) {
    return { ...company, slugs: [...new Set([...company.slugs, page])].slice(0, 3) };
  }
  return { slug: page, profile: null, via: "mismatch", requested: page, slugs: [page] };
}

/** Heuristic hash-suffix stripping is on unless the function variable B2B_SLUG_ALIAS_STEM_MATCH is "false". */
export function stemMatchEnabled(env) {
  return String(env?.B2B_SLUG_ALIAS_STEM_MATCH ?? "").trim().toLowerCase() !== "false";
}
