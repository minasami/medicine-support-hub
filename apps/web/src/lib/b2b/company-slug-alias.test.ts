import { test } from "node:test";
import assert from "node:assert/strict";
import {
  b2bCardCompany,
  hashVerifies,
  keyMatches,
  lookupPlan,
  pickProfile,
  prefixVariants,
  safeAliasSlug,
  resolveProfileWithReads,
  slugKey,
  splitHashSuffix,
} from "./company-slug-alias.ts";
import { seoEntitySlug } from "../seo-entities.ts";
// The server copy. Both must stay in lock step: the browser result is a hint, the server result is authoritative.
import * as server from "../../../../../functions/b2b-service/src/slug-alias.js";

const row = (company_slug: string, display_name = company_slug) => ({ company_slug, display_name });

test("hash generation is identical in the browser and in b2b-service", () => {
  for (const name of ["Eva Pharma", "EVA PHARMA", "Soul Pharma", "الشركة المصرية", "Amoun", "O'Brien & Sons Ltd.", "  spaced   out  ", "Ünïcode Café", ""]) {
    assert.equal(server.seoEntitySlug(name), seoEntitySlug(name), `hash parity for "${name}"`);
  }
});

test("hash suffix rules (6-7 chars, must contain a digit, stem key >= 3)", () => {
  assert.deepEqual(splitHashSuffix("eva-pharma-1a2b3c4"), { stem: "eva-pharma", suffix: "1a2b3c4" });
  for (const none of ["abc-company", "abc-pharmacy", "eva-pharma", "ab-1a2b3c4", "eva-pharma-12345", "evapharma", "eva-pharma-1a2b3c4d"]) {
    assert.equal(splitHashSuffix(none), null, none);
  }
  assert.equal(slugKey("Eva-Pharma_1"), "evapharma1");
  assert.equal(safeAliasSlug(`${"a".repeat(120)}`), "a".repeat(120));
  assert.equal(safeAliasSlug(`${"a".repeat(121)}`), "", "over-long slugs are rejected, not truncated");
});

test("exact slug wins; hashed and compact slugs resolve to the canonical profile", () => {
  const rows = [row("eva-pharma", "Eva Pharma"), row("amoun", "Amoun")];
  assert.equal(pickProfile("eva-pharma", rows).profile?.company_slug, "eva-pharma");
  assert.equal(pickProfile("eva-pharma", rows).via, "exact");
  const hashed = pickProfile("eva-pharma-1a2b3c4", rows);
  assert.equal(hashed.profile?.company_slug, "eva-pharma");
  assert.equal(hashed.via, "key");
  assert.equal(pickProfile("evapharma", rows).profile?.company_slug, "eva-pharma");
  assert.equal(pickProfile("EVAPHARMA", rows).profile?.company_slug, "eva-pharma");
});

test("hash-verified match (exact seoEntitySlug of the display name, letters-only and 5-char hashes included)", () => {
  for (const [name, canonical] of [["Nile Pharma", "nile-pharmaceuticals"], ["Luxor Pharma", "luxor-pharmaceuticals"], ["Sigma Pharma", "sigma-group"]]) {
    const rows = [row(canonical, name)];
    const picked = pickProfile(seoEntitySlug(name), rows);
    assert.equal(picked.profile?.company_slug, canonical, name);
    assert.equal(picked.via, "hash", name);
    assert.equal(hashVerifies(seoEntitySlug(name), rows[0]), true, name);
    assert.equal(pickProfile(`${seoEntitySlug(name).replace(/-[^-]+$/, "")}-9z9z9z9`, rows).profile, null, name);
  }
});

test("vice versa: a hashed canonical slug is found from the plain and compact slug", () => {
  const rows = [row("abc-pharma-1a2b3c4", "ABC Pharma")];
  assert.equal(pickProfile("abc-pharma", rows).profile?.company_slug, "abc-pharma-1a2b3c4");
  assert.equal(pickProfile("abcpharma", rows).profile?.company_slug, "abc-pharma-1a2b3c4");
});

test("collisions resolve to nothing", () => {
  const clash = [row("eva-pharma"), row("evapharma")];
  assert.deepEqual(pickProfile("eva-pharma-1a2b3c4", clash), { profile: null, via: "ambiguous" });
  assert.equal(pickProfile("eva-pharma", clash).profile?.company_slug, "eva-pharma", "exact is not affected");
  const hashes = [row("abc-pharma-1111aaa"), row("abc-pharma-2222bbb")];
  assert.equal(pickProfile("abc-pharma", hashes).profile, null);
  assert.equal(pickProfile("abc-pharma-3333ccc", hashes).profile, null);
});

test("hyphenated starts (al-, el-, e-l-) collide and resolve correctly", () => {
  assert.deepEqual(prefixVariants("abc"), ["abc", "a-bc", "ab-c", "a-b-c"]);
  assert.deepEqual(lookupPlan("eva-pharma-1a2b3c4")?.prefixes, ["eva", "e-va", "ev-a", "e-v-a"]);
  assert.equal(pickProfile("alnoorpharma", [row("al-noor-pharma"), row("alnoor-pharma")]).profile, null);
  assert.equal(pickProfile("elnasr", [row("el-nasr"), row("amoun")]).profile?.company_slug, "el-nasr");
  assert.equal(pickProfile("el-nasr-1a2b3c4", [row("el-nasr"), row("e-l-nasr")]).profile, null);
});

test("no-match cases never fall back to another company (Soul Pharma included)", () => {
  const rows = [row("soul-pharma", "Soul Pharma"), row("abc", "ABC"), row("ab", "AB")];
  for (const slug of ["soulpharmacy-1a2b3c4", "soul-pharma-labs", "abc-company", "abc-pharmacy", "ab-1a2b3c4", "unknown-1a2b3c4", "", "../x", "a b"]) {
    assert.equal(pickProfile(slug, rows).profile, null, slug);
  }
  assert.equal(keyMatches("soulpharmacy", "soul-pharma"), false);
});

test("browser and server pick the same profile for every slug in the matrix", () => {
  const profiles = [row("luxor-pharma", "Luxor Pharma"), row("eva-pharma", "Eva Pharma"), row("amoun", "Amoun"), row("abc-pharma-1a2b3c4", "ABC Pharma"), row("nile-pharmaceuticals", "Nile Pharma"), row("soul-pharma", "Soul Pharma")];
  const clash = [row("eva-pharma"), row("evapharma"), row("al-noor-pharma"), row("alnoor-pharma")];
  const slugs = [
    "alnoorpharma", "eva-pharma-branch1", seoEntitySlug("Luxor Pharma"), "eva-pharma", "evapharma", "eva-pharma-1a2b3c4", "amoun-zz11zz", "amoun", "abc-pharma", "abcpharma", "abc-pharma-1a2b3c4", "abc-pharma-9z9z9z9",
    seoEntitySlug("Nile Pharma"), seoEntitySlug("NILE PHARMA"), "soulpharmacy-1a2b3c4", "soul-pharma", "soulpharma", "abc-company", "ab-1a2b3c4", "", "x",
  ];
  for (const set of [profiles, clash]) {
    for (const slug of slugs) {
      const mine = pickProfile(slug, set);
      const theirs = server.pickProfile(slug, set);
      assert.equal(mine.profile?.company_slug ?? null, theirs.profile?.company_slug ?? null, `slug "${slug}"`);
      assert.equal(mine.via, theirs.via, `via for "${slug}"`);
      assert.deepEqual(lookupPlan(slug), server.lookupPlan(slug), `plan for "${slug}"`);
    }
  }
});

test("b2bCardCompany: verified profile gives the canonical slug; fallbacks and misses keep the page slug", () => {
  const verified = { company_slug: "eva-pharma", display_name: "Eva Pharma", verification_status: "verified" };
  assert.deepEqual(b2bCardCompany({ pageSlug: "eva-pharma-1a2b3c4", pageName: "Eva Pharma Egypt", official: verified }), { slug: "eva-pharma", name: "Eva Pharma" });
  // The built-in encyclopedia fallback (Soul Pharma / Eva) is never a B2B company.
  const fallback = { company_slug: "soul-pharma", display_name: "SOUL PHARMA", verification_status: "encyclopedia" };
  const forFallback = b2bCardCompany({ pageSlug: "soulpharmacy-1a2b3c4", pageName: "SOUL PHARMA", official: fallback });
  assert.equal(forFallback.slug, "soulpharmacy-1a2b3c4", "the page slug, not the fallback's soul-pharma");
  assert.notEqual(forFallback.name, "SOUL PHARMA", "the fallback label is not used");
  assert.deepEqual(b2bCardCompany({ pageSlug: "stranger-1a2b3c4", pageName: "Stranger Ltd", official: null }), { slug: "stranger-1a2b3c4", name: "Stranger Ltd" });
  // An unsafe canonical slug is never sent.
  assert.equal(b2bCardCompany({ pageSlug: "p-page", pageName: "P", official: { ...verified, company_slug: "../x" } }).slug, "p-page");
});

test("resolveProfileWithReads: exact stops after one read; aliases read one capped prefix page", async () => {
  const calls: unknown[] = [];
  const mk = (rows: Array<ReturnType<typeof row>>, fetched = rows.length) => async (query: unknown) => {
    calls.push(query);
    return { rows: "slugs" in (query as object) ? rows.filter((r) => (query as { slugs: string[] }).slugs.includes(r.company_slug)) : rows, fetched };
  };
  const eva = [row("eva-pharma", "Eva Pharma")];

  assert.equal((await resolveProfileWithReads("eva-pharma", mk(eva)))?.profile.company_slug, "eva-pharma");
  assert.equal(calls.length, 1, "exact slug: one read");

  calls.length = 0;
  const hashed = await resolveProfileWithReads("eva-pharma-1a2b3c4", mk(eva));
  assert.equal(hashed?.profile.company_slug, "eva-pharma");
  assert.equal(calls.length, 2, "alias: the exact read plus one prefix page, so a sibling would be seen");
  assert.deepEqual(calls[0], { slugs: ["eva-pharma-1a2b3c4", "eva-pharma"] });
  assert.deepEqual(calls[1], { prefixes: ["eva", "e-va", "ev-a", "e-v-a"], limit: 25 });

  // A sibling sharing the key that only the prefix page reveals is a collision.
  const sibling = [row("eva-pharma"), row("evapharma")];
  const reads = async (query: { slugs: string[] } | { prefixes: string[]; limit: number }) => ({
    rows: "slugs" in query ? sibling.filter((r) => query.slugs.includes(r.company_slug)) : sibling,
    fetched: "slugs" in query ? 1 : 2,
  });
  assert.equal(await resolveProfileWithReads("eva-pharma-1a2b3c4", reads), null);

  // A full page of 25 documents is treated as no match, judged on the raw count (not the filtered rows).
  const full = async (query: { slugs: string[] } | { prefixes: string[]; limit: number }) =>
    "slugs" in query ? { rows: [], fetched: 0 } : { rows: eva, fetched: 25 };
  assert.equal(await resolveProfileWithReads("evapharma", full), null);
  const notFull = async (query: { slugs: string[] } | { prefixes: string[]; limit: number }) =>
    "slugs" in query ? { rows: [], fetched: 0 } : { rows: eva, fetched: 3 };
  assert.equal((await resolveProfileWithReads("evapharma", notFull))?.profile.company_slug, "eva-pharma");

  // Read errors and unsafe slugs: null, never a fallback.
  assert.equal(await resolveProfileWithReads("evapharma", async () => { throw new Error("denied"); }), null);
  assert.equal(await resolveProfileWithReads("../x", mk(eva)), null);
});
