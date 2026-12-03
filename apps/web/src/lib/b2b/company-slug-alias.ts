/**
 * Company slug alias resolution (browser copy).
 *
 * A company page can be reached with a slug that is not the profile's canonical
 * `industry_company_profiles.company_slug`:
 *   - a directory slug with a hash suffix:  "eva-pharma-1a2b3c4"  -> "eva-pharma"
 *   - the compact SEO route slug:           "evapharma"           -> "eva-pharma"
 *
 * This file is a UX helper: it lets the public company page find the verified profile and send the
 * canonical slug with an order request. It is NOT trusted by the server. functions/b2b-service
 * (src/slug-alias.js) re-resolves from Appwrite on every request with the same rules, and
 * company-slug-alias.test.ts checks that both copies agree (including hash generation).
 *
 * Safety rules (a wrong match would show another company's profile, or send it an order):
 *   1. An exact canonical slug always wins.
 *   2. Tiers: hash-verified, then key match. More than one matching profile in a tier = collision =
 *      no match (never pick one).
 *   3. A hash suffix is 6-7 chars of [a-z0-9] containing a digit, so words like "company" are never
 *      stripped. Two different hash suffixes never match each other. A slug that is exactly
 *      seoEntitySlug(display name) is hash-verified without those limits.
 *   4. Keys shorter than 3 characters never match. No substring / "includes" matching.
 *   5. No match means "no company": callers must NOT substitute a built-in fallback (e.g. Soul Pharma)
 *      for B2B.
 */
import { isVerifiedOfficialStatus } from "../company-profile-fallbacks.ts";
import { humanizeCompanySlug, seoEntitySlug } from "../seo-entities.ts";

export const MIN_KEY_LENGTH = 3;
/** A prefix read that returns a full page may hide the real match: treated as no match. */
export const PREFIX_LIMIT = 25;
/** seoEntitySlug never emits more than 7 hash characters (a 32-bit value in base 36). */
const HASH_SUFFIX = /^(.+)-([a-z0-9]{6,7})$/;

export type AliasProfileRow = { company_slug: string; display_name?: string | null; id?: string };
export type AliasVia = "exact" | "hash" | "key";
export type AliasPick<T extends AliasProfileRow> =
  | { profile: T; via: AliasVia }
  | { profile: null; via: "none" | "ambiguous" };

const SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function safeAliasSlug(value: unknown): string {
  const slug = String(value ?? "").trim().toLowerCase();
  return slug.length <= 120 && SAFE_SLUG.test(slug) ? slug : "";
}

/** Lower-case letters and digits only: "Eva-Pharma" and "evapharma" share a key. */
export function slugKey(value: unknown): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function splitHashSuffix(value: unknown): { stem: string; suffix: string } | null {
  const slug = String(value ?? "").trim().toLowerCase();
  const match = HASH_SUFFIX.exec(slug);
  if (!match || !/\d/.test(match[2]) || slugKey(match[1]).length < MIN_KEY_LENGTH) return null;
  return { stem: match[1], suffix: match[2] };
}

function nameVariants(profile: AliasProfileRow): string[] {
  const name = String(profile.display_name || "").replace(/\s+/g, " ").trim();
  return name ? [...new Set([name, name.toUpperCase(), name.toLowerCase()])] : [];
}

/** True when `requested` is exactly seoEntitySlug() of one of the profile's names. */
export function hashVerifies(requested: string, profile: AliasProfileRow): boolean {
  const slug = String(requested || "").toLowerCase();
  return nameVariants(profile).some((name) => seoEntitySlug(name) === slug);
}

/** Same stem (ignoring case/hyphens) with at most one side hashed, or the same hash on both. */
export function keyMatches(requested: string, canonical: string): boolean {
  const a = splitHashSuffix(requested);
  const b = splitHashSuffix(canonical);
  if (a && b && a.suffix !== b.suffix) return false;
  const left = slugKey(a ? a.stem : requested);
  const right = slugKey(b ? b.stem : canonical);
  return left.length >= MIN_KEY_LENGTH && left === right;
}

export type LookupPlan = { slug: string; exact: string[]; prefixes: string[] };

/**
 * The first 3 letters/digits of a key can sit in a slug with hyphens after the 1st and/or 2nd character
 * ("al-noor", "e-l-nasr"), so the startsWith read covers every hyphen placement (one OR query).
 */
export function prefixVariants(key3: string): string[] {
  if (key3.length !== MIN_KEY_LENGTH) return [];
  const [a, b, c] = key3;
  return [`${a}${b}${c}`, `${a}-${b}${c}`, `${a}${b}-${c}`, `${a}-${b}-${c}`];
}

/** Slugs worth an exact (indexed) read, and the prefix variants for the capped fallback read. */
export function lookupPlan(requested: unknown): LookupPlan | null {
  const slug = safeAliasSlug(requested);
  if (!slug) return null;
  const split = splitHashSuffix(slug);
  const stem = split ? safeAliasSlug(split.stem) : "";
  const exact = [...new Set([slug, stem].filter(Boolean))];
  const key = slugKey(split ? split.stem : slug);
  const prefixes = key.length >= MIN_KEY_LENGTH ? prefixVariants(key.slice(0, MIN_KEY_LENGTH)) : [];
  return { slug, exact, prefixes };
}

function distinct<T extends AliasProfileRow>(rows: T[]): T[] {
  const seen = new Map<string, T>();
  for (const row of rows) {
    const id = row.id || safeAliasSlug(row.company_slug);
    if (id && !seen.has(id)) seen.set(id, row);
  }
  return [...seen.values()];
}

/** Pure decision over already-read profile rows (no I/O). Mirrors pickProfile in b2b-service. */
export function pickProfile<T extends AliasProfileRow>(requested: unknown, rows: T[]): AliasPick<T> {
  const slug = safeAliasSlug(requested);
  if (!slug) return { profile: null, via: "none" };
  const profiles = distinct((rows || []).filter((row) => row && safeAliasSlug(row.company_slug)));

  const exact = profiles.find((row) => safeAliasSlug(row.company_slug) === slug);
  if (exact) return { profile: exact, via: "exact" };

  const tiers: Array<[AliasVia, (row: T) => boolean]> = [
    ["hash", (row) => hashVerifies(slug, row)],
    ["key", (row) => keyMatches(slug, safeAliasSlug(row.company_slug))],
  ];
  for (const [via, test] of tiers) {
    const hits = profiles.filter(test);
    if (hits.length === 1) return { profile: hits[0], via };
    if (hits.length > 1) return { profile: null, via: "ambiguous" };
  }
  return { profile: null, via: "none" };
}

/**
 * Slug and name the B2B order card sends for a company page.
 *  - A verified workspace profile (matched by canonical or alias slug): its canonical `company_slug`
 *    and display name.
 *  - Anything else, including the built-in encyclopedia fallbacks (Soul Pharma / Eva): the page slug
 *    unchanged and a name humanized from it. The fallback label is never used, so a page whose profile
 *    was not found cannot present itself, or be ordered from, as a fallback company. The server
 *    decides (unverified => MedS Hub admin only).
 */
export function b2bCardCompany(input: {
  pageSlug: string;
  pageName: string;
  official: { company_slug: string; display_name: string; verification_status: string } | null;
}): { slug: string; name: string } {
  const { pageSlug, pageName, official } = input;
  if (official && isVerifiedOfficialStatus(official.verification_status) && safeAliasSlug(official.company_slug)) {
    return { slug: safeAliasSlug(official.company_slug), name: official.display_name || pageName };
  }
  return { slug: pageSlug, name: official ? humanizeCompanySlug(pageSlug) : pageName };
}

/**
 * Read orchestration shared by the browser fetch and its tests. `read` performs ONE capped read and
 * returns the mapped rows and the number of documents the server returned BEFORE any client filtering
 * (the cap check must use that number). Same order as the server: exact + hash-stem, then (unless the
 * slug was exact) one prefix page that must be smaller than PREFIX_LIMIT. Any error => null.
 */
export async function resolveProfileWithReads<T extends AliasProfileRow>(
  requested: unknown,
  read: (query: { slugs: string[] } | { prefixes: string[]; limit: number }) => Promise<{ rows: T[]; fetched: number }>,
): Promise<{ profile: T; via: AliasVia } | null> {
  const plan = lookupPlan(requested);
  if (!plan) return null;
  try {
    const first = await read({ slugs: plan.exact });
    let picked: AliasPick<T> = pickProfile(plan.slug, first.rows);
    if (picked.via !== "exact") {
      picked = { profile: null, via: "none" };
      if (plan.prefixes.length) {
        const page = await read({ prefixes: plan.prefixes, limit: PREFIX_LIMIT });
        if (page.fetched < PREFIX_LIMIT) picked = pickProfile(plan.slug, [...first.rows, ...page.rows]);
      }
    }
    return picked.profile ? { profile: picked.profile, via: picked.via as AliasVia } : null;
  } catch {
    return null;
  }
}
