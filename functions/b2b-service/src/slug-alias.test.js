import { test } from "node:test";
import assert from "node:assert/strict";
import { handleAction } from "./actions.js";
import { CONSENT_VERSION } from "./access.js";
import { createAppwriteStore, createMemoryStore } from "./store.js";
import { PREFIX_LIMIT, hashVerifies, keyMatches, lookupPlan, pickProfile, prefixVariants, resolveCompany, resolveOrderCompany, seoEntitySlug, shortHash, splitHashSuffix, stemMatchEnabled } from "./slug-alias.js";

const buyer = { $id: "user_buyer", email: "pharmacy@example.com", labels: [] };
const mailEnv = { RESEND_API_KEY: "re_test_key_1234567890", B2B_FROM_EMAIL: "MedS Hub <b2b@example.com>", B2B_ADMIN_EMAIL: "admin@example.com" };
const identity = { buyer_type: "pharmacy", buyer_name: "Test Pharmacy", licence_number: "PH-0001", phone: "+20 100 000 0000", city: "Cairo", licence_declared: true, data_consent: true, consent_version: CONSENT_VERSION };
const orderBody = (extra = {}) => ({ ...identity, company_slug: "eva-pharma", company_name: "Eva Pharma", product_name: "", product_source: "portfolio", product_canonical_id: "12345", quantity: "20", ...extra });
const mailer = () => {
  const sent = [];
  return { sent, fetchImpl: async (url, init) => (sent.push(JSON.parse(init.body)), { ok: true, json: async () => ({ id: "m" }) }) };
};
const profile = (slug, name, extra = {}) => ({ is_public: true, company_slug: slug, display_name: name, verification_status: "verified", contact_email: `orders@${slug}.example`, team_id: `team_${slug}`, ...extra });
const storeWith = (...profiles) => {
  const store = createMemoryStore();
  for (const p of profiles) store.seedCompany(p);
  return store;
};
const slugOf = async (store, requested) => (await resolveCompany(store, requested)).profile?.company_slug ?? null;

test("hash generation matches the browser's seoEntitySlug (same FNV-1a base-36 slice)", () => {
  assert.equal(shortHash("Eva Pharma"), shortHash("Eva Pharma"));
  assert.match(seoEntitySlug("Eva Pharma"), /^eva-pharma-[a-z0-9]{1,7}$/);
  assert.equal(seoEntitySlug("  "), `entity-${shortHash("  ")}`);
  // Known vector, computed once from apps/web/src/lib/seo-entities.ts and pinned here.
  assert.equal(shortHash("a"), (Math.imul(2166136261 ^ 97, 16777619) >>> 0).toString(36).slice(0, 7));
});

test("hash suffix detection: 6-7 chars with a digit; plain words are never a suffix", () => {
  assert.deepEqual(splitHashSuffix("eva-pharma-1a2b3c4"), { stem: "eva-pharma", suffix: "1a2b3c4" });
  assert.equal(splitHashSuffix("abc-company"), null);
  assert.equal(splitHashSuffix("abc-pharmacy"), null);
  assert.equal(splitHashSuffix("eva-pharma"), null);
  assert.equal(splitHashSuffix("ab-1a2b3c4"), null, "stem key shorter than 3");
  assert.equal(splitHashSuffix("eva-pharma-12345"), null, "numeric directory ids are not hashes");
  assert.equal(splitHashSuffix("eva-pharma-1a2b3c4d"), null, "seoEntitySlug never emits 8 hash characters");
  assert.equal(splitHashSuffix("evapharma"), null);
});

test("exact canonical slug always wins and is never re-mapped", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"), profile("eva-pharma-1a2b3c4", "Eva Pharma Group"));
  assert.equal(await slugOf(store, "eva-pharma"), "eva-pharma");
  assert.equal(await slugOf(store, "eva-pharma-1a2b3c4"), "eva-pharma-1a2b3c4");
  assert.equal((await resolveCompany(store, "eva-pharma")).via, "exact");
});

test("hashed directory slug resolves to the canonical profile slug (hash-suffix stem)", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"), profile("amoun", "Amoun"));
  const r = await resolveCompany(store, "eva-pharma-1a2b3c4");
  assert.equal(r.slug, "eva-pharma");
  assert.equal(r.via, "key");
  assert.deepEqual(r.slugs, ["eva-pharma", "eva-pharma-1a2b3c4"]);
  assert.equal(r.requested, "eva-pharma-1a2b3c4");
});

test("hashed slug that is the exact seoEntitySlug of the display name is hash-verified (letters-only and 5-char hashes too)", async () => {
  // "Luxor Pharma" hashes to letters only ("uzdisw"), "Sigma Pharma" to 5 characters ("5xwn1"): neither is a "hash suffix"
  // for key matching, but both are verified by recomputing seoEntitySlug(display_name).
  for (const [name, canonical] of [["Luxor Pharma", "luxor-pharmaceuticals"], ["Sigma Pharma", "sigma-group"], ["Nile Pharma", "nile-pharmaceuticals"]]) {
    const hashed = seoEntitySlug(name);
    const store = storeWith(profile(canonical, name));
    assert.equal(hashVerifies(hashed, store._companies[0]), true, name);
    const r = await resolveCompany(store, hashed);
    assert.equal(r.slug, canonical, name);
    assert.equal(r.via, "hash", name);
    // The same stem with another hash is NOT verified and does not share a key with the profile: no match.
    assert.equal(await slugOf(store, `${hashed.slice(0, hashed.lastIndexOf("-"))}-9z9z9z9`), null, name);
  }
  assert.equal(splitHashSuffix(seoEntitySlug("Luxor Pharma")), null, "letters-only hashes are never stripped heuristically");
  assert.equal(await slugOf(storeWith(profile("luxor-pharma", "Luxor Pharma")), seoEntitySlug("Luxor Pharma")), "luxor-pharma", "exact seoEntitySlug of the display name verifies against any canonical slug");
});

test("compact route slug (SEO path without hyphens) resolves through the capped prefix read", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"), profile("amoun", "Amoun"));
  const r = await resolveCompany(store, "evapharma");
  assert.equal(r.slug, "eva-pharma");
  assert.equal(r.via, "key");
  assert.equal(await slugOf(store, "EVAPHARMA"), "eva-pharma", "case is normalised");
});

test("vice versa: a hashed canonical profile slug is found from the plain or compact slug", async () => {
  const store = storeWith(profile("abc-pharma-1a2b3c4", "ABC Pharma"));
  assert.equal(await slugOf(store, "abc-pharma"), "abc-pharma-1a2b3c4");
  assert.equal(await slugOf(store, "abcpharma"), "abc-pharma-1a2b3c4");
  assert.equal(await slugOf(store, "abc-pharma-1a2b3c4"), "abc-pharma-1a2b3c4");
});

test("collision: two profiles that share a key resolve to NOTHING, never to one of them", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"), profile("evapharma", "Evapharma Trading"));
  assert.equal(await slugOf(store, "eva-pharma-1a2b3c4"), null);
  assert.equal((await resolveCompany(store, "eva-pharma-1a2b3c4")).via, "ambiguous");
  assert.equal(await slugOf(store, "EVA--pharma"), null, "unsafe slug shape");
  // Exact slugs are unaffected by the collision.
  assert.equal(await slugOf(store, "eva-pharma"), "eva-pharma");
  assert.equal(await slugOf(store, "evapharma"), "evapharma");
});

test("collision: same stem with two different hashes is ambiguous for the plain slug and distinct for a third hash", async () => {
  const store = storeWith(profile("abc-pharma-1111aaa", "ABC Pharma"), profile("abc-pharma-2222bbb", "Abc Pharma"));
  assert.equal(await slugOf(store, "abc-pharma"), null);
  assert.equal(await slugOf(store, "abc-pharma-3333ccc"), null, "a different hash never matches");
  assert.equal(await slugOf(store, "abc-pharma-1111aaa"), "abc-pharma-1111aaa");
});

test("no-match cases fail safe (no fallback company)", async () => {
  const store = storeWith(profile("soul-pharma", "Soul Pharma"), profile("abc", "ABC"), profile("ab", "AB"));
  assert.equal(await slugOf(store, "soulpharmacy-1a2b3c4"), null, "no substring matching: soulpharmacy is not soul-pharma");
  assert.equal(await slugOf(store, "soul-pharma-labs"), null);
  assert.equal(await slugOf(store, "abc-company"), null, "a word suffix is not a hash");
  assert.equal(await slugOf(store, "abc-pharmacy"), null);
  assert.equal(await slugOf(store, "ab-1a2b3c4"), null, "keys shorter than 3 never match");
  assert.equal(await slugOf(store, "totally-unknown-1a2b3c4"), null);
  assert.equal(await slugOf(store, ""), null);
  assert.equal(await slugOf(store, "../etc"), null);
  const r = await resolveCompany(store, "totally-unknown-1a2b3c4");
  assert.equal(r.profile, null);
  assert.deepEqual(r.slugs, ["totally-unknown-1a2b3c4"]);
});

test("a full prefix page (cap hit) is treated as no match instead of guessing", async () => {
  const store = createMemoryStore();
  for (let i = 0; i < PREFIX_LIMIT; i += 1) store.seedCompany(profile(`eva-co-${i}`, `Eva Co ${i}`));
  store.seedCompany(profile("eva-pharma", "Eva Pharma"));
  assert.equal(await slugOf(store, "evapharma"), null);
  assert.equal(await slugOf(store, "eva-pharma"), "eva-pharma", "exact reads never depend on the cap");
});

test("admin alias override maps an alias slug to a canonical profile (single hop, profile must exist)", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"));
  store.seedOverride({ company_slug: "evapharma-for-pharm", canonical_slug: "eva-pharma", override_kind: "alias" });
  const r = await resolveCompany(store, "evapharma-for-pharm");
  assert.equal(r.slug, "eva-pharma");
  assert.equal(r.via, "override");

  store.seedOverride({ company_slug: "ghost-alias", canonical_slug: "ghost-company", override_kind: "alias" });
  assert.equal(await slugOf(store, "ghost-alias"), null, "target profile does not exist");

  store.seedOverride({ company_slug: "hidden-co", canonical_slug: "eva-pharma", override_kind: "hide" });
  store.seedOverride({ company_slug: "renamed-co", canonical_slug: "eva-pharma", override_kind: "rename" });
  assert.equal(await slugOf(store, "hidden-co"), null, "only alias overrides count");
  assert.equal(await slugOf(store, "renamed-co"), null);

  store.seedOverride({ company_slug: "twice", canonical_slug: "eva-pharma", override_kind: "alias" });
  store.seedOverride({ company_slug: "twice", canonical_slug: "amoun", override_kind: "alias" });
  assert.equal(await slugOf(store, "twice"), null, "conflicting overrides are ignored");
});

test("an override never re-maps an exact canonical slug, and a missing (404) overrides collection is not an error", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"), profile("amoun", "Amoun"));
  store.seedOverride({ company_slug: "amoun", canonical_slug: "eva-pharma", override_kind: "alias" });
  assert.equal(await slugOf(store, "amoun"), "amoun");
  store.breakOverrides(); // 404: collection not provisioned
  assert.equal(await slugOf(store, "nothing-1a2b3c4"), null);
  assert.equal(await slugOf(store, "eva-pharma-1a2b3c4"), "eva-pharma");
  store.breakOverrides(503); // transient error: fail closed, do not skip a possible redirect
  await assert.rejects(() => resolveCompany(store, "eva-pharma-1a2b3c4"), { status: 503 });
});

test("profiles with a hyphen in their first letters (al-, el-, e-l-) are found and collide correctly", async () => {
  const clash = storeWith(profile("al-noor-pharma", "Al Noor Pharma"), profile("alnoor-pharma", "Alnoor Pharma"));
  assert.equal(await slugOf(clash, "alnoorpharma"), null, "both share the key alnoorpharma: collision, not a silent pick");
  assert.equal(await slugOf(clash, "alnoor-pharma-1a2b3c4"), null);
  assert.equal(await slugOf(clash, "al-noor-pharma"), "al-noor-pharma", "exact still wins");

  const hashes = storeWith(profile("al-noor-pharma-1111aaa", "A"), profile("alnoor-pharma-2222bbb", "B"));
  assert.equal(await slugOf(hashes, "al-noor-pharma"), null);

  const el = storeWith(profile("el-nasr", "El Nasr"), profile("e-l-nasr", "E L Nasr"));
  assert.equal(await slugOf(el, "el-nasr-1a2b3c4"), null, "el-nasr and e-l-nasr share a key");

  const single = storeWith(profile("el-nasr", "El Nasr"), profile("amoun", "Amoun"));
  assert.equal(await slugOf(single, "elnasr"), "el-nasr", "compact route slug finds a profile that starts with el-");
  assert.equal(await slugOf(single, "el-nasr-1a2b3c4"), "el-nasr");
});

test("stem matching can be switched off: overrides, hash-verified and compact matching keep working", async () => {
  assert.equal(stemMatchEnabled({}), true);
  assert.equal(stemMatchEnabled({ B2B_SLUG_ALIAS_STEM_MATCH: "false" }), false);
  const store = storeWith(profile("eva-pharma", "Eva Pharma"));
  const off = { stemMatch: false };
  assert.equal((await resolveCompany(store, "eva-pharma-1a2b3c4")).slug, "eva-pharma");
  assert.equal((await resolveCompany(store, "eva-pharma-1a2b3c4", off)).profile, null);
  assert.equal((await resolveCompany(store, "evapharma", off)).slug, "eva-pharma", "no hash involved");
  assert.equal((await resolveCompany(store, seoEntitySlug("Eva Pharma"), off)).slug, "eva-pharma", "verified against the display name");
  store.seedOverride({ company_slug: "eva-x-1a2b3c4", canonical_slug: "eva-pharma", override_kind: "alias" });
  assert.equal((await resolveCompany(store, "eva-x-1a2b3c4", off)).slug, "eva-pharma");
  // A code that merely looks like a hash is stripped by default (documented heuristic) and not with the switch off.
  assert.equal((await resolveCompany(store, "eva-pharma-branch1")).slug, "eva-pharma");
  assert.equal((await resolveCompany(store, "eva-pharma-branch1", off)).profile, null);
});

test("an alias override that cannot be used never falls through to guessing", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma"), profile("amoun", "Amoun"));
  // dangling target: the admin mapped the slug to a profile that does not exist (yet)
  store.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "eva-pharma-intl", override_kind: "alias" });
  const dangling = await resolveCompany(store, "eva-pharma-1a2b3c4");
  assert.equal(dangling.profile, null);
  assert.equal(dangling.via, "override_dangling");
  // conflict: two targets for one alias slug, although the slug also key-matches eva-pharma
  store.seedOverride({ company_slug: "evapharma-9z9z9z9", canonical_slug: "eva-pharma", override_kind: "alias" });
  store.seedOverride({ company_slug: "evapharma-9z9z9z9", canonical_slug: "amoun", override_kind: "alias" });
  const conflict = await resolveCompany(store, "evapharma-9z9z9z9");
  assert.equal(conflict.profile, null);
  assert.equal(conflict.via, "override_conflict");
  // a full override page (cap) is treated as unusable
  const capped = storeWith(profile("eva-pharma", "Eva Pharma"));
  for (let i = 0; i < 5; i += 1) capped.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "eva-pharma", override_kind: i ? "hide" : "alias" });
  assert.equal((await resolveCompany(capped, "eva-pharma-1a2b3c4")).via, "override_conflict");
  // a malformed or self-referencing alias row next to a valid one is unusable too
  const bad = storeWith(profile("eva-pharma", "Eva Pharma"));
  bad.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "eva-pharma", override_kind: "alias" });
  bad.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "eva-pharma-1a2b3c4", override_kind: "alias" });
  assert.equal((await resolveCompany(bad, "eva-pharma-1a2b3c4")).via, "override_conflict");
  // five non-alias rows may hide an alias row behind the cap
  const hidden = storeWith(profile("eva-pharma", "Eva Pharma"));
  for (let i = 0; i < 5; i += 1) hidden.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "x", override_kind: "hide" });
  assert.equal((await resolveCompany(hidden, "eva-pharma-1a2b3c4")).via, "override_conflict");
  // non-alias overrides for the slug are ignored and matching continues
  const hideOnly = storeWith(profile("eva-pharma", "Eva Pharma"));
  hideOnly.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "x", override_kind: "hide" });
  assert.equal((await resolveCompany(hideOnly, "eva-pharma-1a2b3c4")).slug, "eva-pharma");
});

test("pure helpers: lookupPlan and keyMatches", () => {
  assert.deepEqual(lookupPlan("Eva-Pharma-1A2B3C4"), { slug: "eva-pharma-1a2b3c4", exact: ["eva-pharma-1a2b3c4", "eva-pharma"], prefixes: ["eva", "e-va", "ev-a", "e-v-a"] });
  assert.deepEqual(prefixVariants("abc"), ["abc", "a-bc", "ab-c", "a-b-c"]);
  assert.equal(lookupPlan("a b"), null);
  assert.deepEqual(lookupPlan("ab").prefixes, []);
  assert.equal(keyMatches("eva-pharma", "evapharma"), true);
  assert.equal(keyMatches("eva-pharma-1a2b3c4", "eva-pharma-1a2b3c4"), true);
  assert.equal(keyMatches("eva-pharma-1a2b3c4", "eva-pharma-9z9z9z9"), false);
  assert.deepEqual(pickProfile("x", []), { profile: null, via: "none" });
});

// ---- end to end through submit_order_request -------------------------------------------------

function catalogStore() {
  const store = storeWith(profile("eva-pharma", "Eva Pharma", { team_id: "team_eva" }), profile("amoun", "Amoun"));
  store.seedCatalog("medicines", { canonical_id: 12345, company_slug: "eva-pharma", name_en: "Eva Product", is_hidden: false });
  store.seedCatalog("medicines", { canonical_id: 777, company_slug: "amoun", name_en: "Amoun Product", is_hidden: false });
  store.seedCatalog("medicines", { canonical_id: 555, company_slug: "eva-pharma-1a2b3c4", name_en: "Alias Keyed Product", is_hidden: false });
  return store;
}
const submit = (store, extra = {}, who = buyer) => {
  const { sent, fetchImpl } = mailer();
  return handleAction(store, "submit_order_request", orderBody(extra), who, mailEnv, fetchImpl).then((out) => ({ out, sent }));
};

test("submit via hashed slug: stored under the canonical slug, company verified, company emailed, team gets read access", async () => {
  const store = catalogStore();
  const { out, sent } = await submit(store, { company_slug: "eva-pharma-1a2b3c4" });
  assert.equal(out.ok, true);
  assert.equal(out.company_notified, true);
  const row = store._orders[0];
  assert.equal(row.company_slug, "eva-pharma");
  assert.equal(row.company_name, "Eva Pharma");
  assert.equal(row.company_verified, true);
  assert.deepEqual(sent.map((m) => m.to[0]).sort(), ["admin@example.com", "orders@eva-pharma.example"]);
  assert.ok(row.$permissions.some((p) => p.includes("team_eva")));
});

test("submit via compact slug and via canonical slug both land on the same company", async () => {
  const a = catalogStore();
  await submit(a, { company_slug: "evapharma" });
  const b = catalogStore();
  await submit(b, { company_slug: "eva-pharma" });
  assert.equal(a._orders[0].company_slug, "eva-pharma");
  assert.equal(b._orders[0].company_slug, "eva-pharma");
  assert.equal(a._orders[0].company_verified, true);
});

test("the server ignores any client-side mapping hints in the body", async () => {
  const store = catalogStore();
  // A client cannot steer the company: extra fields are not read, company_name is only a label hint.
  await submit(store, { company_slug: "evapharma-9z9z9z9", company_canonical_slug: "amoun", canonical_slug: "amoun", company_name: "Amoun", product_canonical_id: "12345" });
  const row = store._orders[0];
  assert.equal(row.company_slug, "eva-pharma");
  assert.equal(row.company_name, "Eva Pharma", "name comes from the profile, not the client");
});

test("unmatched or ambiguous slug is recorded unverified: admin email only, no company team, no fallback company", async () => {
  const none = catalogStore();
  none.seedCatalog("medicines", { canonical_id: 999, company_slug: "stranger-1a2b3c4", name_en: "Stranger Product", is_hidden: false });
  const { out, sent } = await submit(none, { company_slug: "stranger-1a2b3c4", product_canonical_id: "999" });
  assert.equal(out.company_notified, false);
  assert.deepEqual(sent.map((m) => m.to[0]), ["admin@example.com"]);
  assert.equal(none._orders[0].company_slug, "stranger-1a2b3c4");
  assert.equal(none._orders[0].company_verified, false);
  assert.equal(none._orders[0].$permissions.length, 3);

  const clash = storeWith(profile("eva-pharma", "Eva Pharma"), profile("evapharma", "Evapharma Trading"));
  clash.seedCatalog("medicines", { canonical_id: 12345, company_slug: "eva-pharma-1a2b3c4", name_en: "X", is_hidden: false });
  const r = await submit(clash, { company_slug: "eva-pharma-1a2b3c4" });
  assert.equal(r.out.company_notified, false);
  assert.equal(clash._orders[0].company_verified, false);
  assert.deepEqual(r.sent.map((m) => m.to[0]), ["admin@example.com"]);
});

test("a soul-pharma look-alike slug never reaches the Soul Pharma profile", async () => {
  const store = storeWith(profile("soul-pharma", "Soul Pharma", { contact_email: "soul@example.com" }));
  store.seedCatalog("medicines", { canonical_id: 12345, company_slug: "soulpharmacy-1a2b3c4", name_en: "Other", is_hidden: false });
  const { out, sent } = await submit(store, { company_slug: "soulpharmacy-1a2b3c4" });
  assert.equal(out.company_notified, false);
  assert.equal(store._orders[0].company_slug, "soulpharmacy-1a2b3c4");
  assert.ok(!sent.some((m) => m.to[0] === "soul@example.com"));
});

test("portfolio check follows the alias: rows keyed by the alias slug count, another company's rows never do", async () => {
  const store = catalogStore();
  await submit(store, { company_slug: "eva-pharma-1a2b3c4", product_canonical_id: "555" });
  assert.equal(store._orders[0].product_name, "Alias Keyed Product");

  const other = catalogStore();
  await assert.rejects(() => submit(other, { company_slug: "eva-pharma-1a2b3c4", product_canonical_id: "777" }), { status: 422, code: "PRODUCT_NOT_IN_PORTFOLIO" });
  assert.equal(other._orders.length, 0);

  // A canonical request does not see rows keyed only by an alias it did not send.
  const canonical = catalogStore();
  await assert.rejects(() => submit(canonical, { company_slug: "eva-pharma", product_canonical_id: "555" }), { status: 422, code: "PRODUCT_NOT_IN_PORTFOLIO" });
});

test("duplicate guard treats the alias and the canonical slug as the same company", async () => {
  const store = catalogStore();
  await submit(store, { company_slug: "eva-pharma-1a2b3c4" });
  await assert.rejects(() => submit(store, { company_slug: "eva-pharma" }), { status: 409 });
});

test("an unverified profile reached by alias is recorded unverified (resolution never upgrades verification)", async () => {
  const store = storeWith(profile("eva-pharma", "Eva Pharma", { verification_status: "pending" }));
  store.seedCatalog("medicines", { canonical_id: 12345, company_slug: "eva-pharma", name_en: "Eva Product", is_hidden: false });
  const { out, sent } = await submit(store, { company_slug: "eva-pharma-1a2b3c4" });
  assert.equal(out.company_notified, false);
  assert.equal(store._orders[0].company_slug, "eva-pharma");
  assert.equal(store._orders[0].company_verified, false);
  assert.deepEqual(sent.map((m) => m.to[0]), ["admin@example.com"]);
});

test("page_slug: the browser's canonical mapping is only kept when the server reproduces it", async () => {
  const ok = catalogStore();
  await submit(ok, { company_slug: "eva-pharma", page_slug: "eva-pharma-1a2b3c4", product_canonical_id: "555" });
  assert.equal(ok._orders[0].company_slug, "eva-pharma");
  assert.equal(ok._orders[0].company_verified, true);
  assert.equal(ok._orders[0].product_name, "Alias Keyed Product", "portfolio also checks the page slug once the mapping is confirmed");

  // The browser claims Amoun for a page that is really an Eva alias: not trusted, recorded unverified under the page slug.
  const lie = catalogStore();
  const { out, sent } = await submit(lie, { company_slug: "amoun", page_slug: "eva-pharma-1a2b3c4", product_canonical_id: "555" });
  assert.equal(out.company_notified, false);
  assert.equal(lie._orders[0].company_slug, "eva-pharma-1a2b3c4");
  assert.equal(lie._orders[0].company_verified, false);
  assert.deepEqual(sent.map((m) => m.to[0]), ["admin@example.com"]);

  // The page slug is ambiguous on the server (a hidden sibling shares its key): the mapping is dropped.
  const clash = storeWith(profile("eva-pharma", "Eva Pharma"), profile("evapharma", "Evapharma Trading", { verification_status: "pending" }));
  clash.seedCatalog("medicines", { canonical_id: 12345, company_slug: "eva-pharma", name_en: "Eva Product", is_hidden: false });
  clash.seedCatalog("medicines", { canonical_id: 556, company_slug: "eva-pharma-1a2b3c4", name_en: "Page Keyed", is_hidden: false });
  await submit(clash, { company_slug: "eva-pharma", page_slug: "eva-pharma-1a2b3c4", product_canonical_id: "556" });
  assert.equal(clash._orders[0].company_verified, false);
  assert.equal(clash._orders[0].company_slug, "eva-pharma-1a2b3c4");
  // ... and the canonical company's own portfolio is not usable for the unmatched page.
  await assert.rejects(() => submit(clash, { company_slug: "eva-pharma", page_slug: "eva-pharma-1a2b3c4", product_canonical_id: "12345" }), { status: 422, code: "PRODUCT_NOT_IN_PORTFOLIO" });

  // A page slug equal to the company slug is a no-op, and a malformed one is rejected.
  const same = catalogStore();
  await submit(same, { company_slug: "eva-pharma", page_slug: "eva-pharma" });
  assert.equal(same._orders[0].company_verified, true);
  for (const bad of ["../x", false, 0, 5, {}, ["eva-pharma"], "Bad Slug"]) {
    await assert.rejects(() => submit(catalogStore(), { page_slug: bad }), { status: 400 }, JSON.stringify(bad));
  }
  for (const empty of [undefined, null, ""]) {
    const ok = catalogStore();
    await submit(ok, { page_slug: empty });
    assert.equal(ok._orders[0].company_verified, true);
  }
  const direct = await resolveOrderCompany(catalogStore(), "eva-pharma", "amoun");
  assert.equal(direct.profile, null, "two different companies never merge");
});

test("end to end: profile read failure errors (not recorded unverified); stem switch and overrides through submit", async () => {
  const failing = catalogStore();
  failing.listCompaniesBySlugs = async () => { throw Object.assign(new Error("Appwrite 503"), { status: 503 }); };
  await assert.rejects(() => submit(failing, { company_slug: "eva-pharma-1a2b3c4" }), { status: 503 });
  assert.equal(failing._orders.length, 0);

  const send = (store, extra, env = {}) => {
    const { sent, fetchImpl } = mailer();
    return handleAction(store, "submit_order_request", orderBody(extra), buyer, { ...mailEnv, ...env }, fetchImpl).then((out) => ({ out, sent }));
  };
  const off = catalogStore();
  const a = await send(off, { company_slug: "eva-pharma-1a2b3c4", product_canonical_id: "555" }, { B2B_SLUG_ALIAS_STEM_MATCH: "false" });
  assert.equal(a.out.company_notified, false, "heuristic stripping is off: unverified, admin only");
  assert.equal(off._orders[0].company_slug, "eva-pharma-1a2b3c4");

  const viaOverride = catalogStore();
  viaOverride.seedOverride({ company_slug: "eva-pharma-1a2b3c4", canonical_slug: "eva-pharma", override_kind: "alias" });
  const b = await send(viaOverride, { company_slug: "eva-pharma-1a2b3c4", product_canonical_id: "555" }, { B2B_SLUG_ALIAS_STEM_MATCH: "false" });
  assert.equal(b.out.company_notified, true);
  assert.equal(viaOverride._orders[0].company_slug, "eva-pharma");
});

test("a full prefix page is a no-match even when the hash-stem profile was already read", async () => {
  const store = createMemoryStore();
  store.seedCompany(profile("eva-pharma", "Eva Pharma"));
  for (let i = 0; i < PREFIX_LIMIT; i += 1) store.seedCompany(profile(`eva-co-${i}`, `Eva Co ${i}`));
  assert.equal(await slugOf(store, "eva-pharma-1a2b3c4"), null);
});

test("two profiles with the same display name in the hash tier collide", async () => {
  const hashed = seoEntitySlug("Nile Pharma");
  const store = storeWith(profile("nile-pharmaceuticals", "Nile Pharma"), profile("nile-group", "Nile Pharma"));
  const r = await resolveCompany(store, hashed);
  assert.equal(r.profile, null);
  assert.equal(r.via, "ambiguous");
});

// ---- Appwrite store: capped reads, indexed attributes --------------------------------------

test("Appwrite store reads are capped and use indexed company_slug queries", async () => {
  const calls = [];
  const request = async (path) => {
    calls.push(decodeURIComponent(path));
    return { documents: [] };
  };
  const store = createAppwriteStore(request);
  await store.listCompaniesBySlugs(["a-b", "a-b", "c"]);
  await store.listCompaniesByPrefix(prefixVariants("eva"), 500);
  await store.listDirectoryAliasOverrides(["x-y"]);
  assert.match(calls[0], /collections\/industry_company_profiles\/documents/);
  assert.match(calls[0], /"method":"equal","attribute":"company_slug","values":\["a-b","c"\]/);
  assert.match(calls[0], /"method":"limit","values":\[2\]/);
  assert.match(calls[1], /"method":"or","values":\[\{"method":"startsWith","attribute":"company_slug","values":\["eva"\]\},\{"method":"startsWith","attribute":"company_slug","values":\["e-va"\]\},\{"method":"startsWith","attribute":"company_slug","values":\["ev-a"\]\},\{"method":"startsWith","attribute":"company_slug","values":\["e-v-a"\]\}\]/);
  assert.match(calls[1], /"method":"limit","values":\[25\]/);
  assert.match(calls[2], /collections\/company_directory_overrides\/documents/);
  assert.match(calls[2], /"method":"limit","values":\[5\]/);
  assert.equal((await store.listCompaniesByPrefix([], 5)).length, 0);
  assert.equal(calls.length, 3, "an empty prefix performs no read");
  await store.listCompaniesByPrefix(["eva"], 5);
  assert.doesNotMatch(calls[3], /"method":"or"/, "a single prefix is sent as a plain startsWith (Appwrite rejects a 1-element or)");
  assert.match(calls[3], /"method":"startsWith","attribute":"company_slug","values":\["eva"\]/);
});
