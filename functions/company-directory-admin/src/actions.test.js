import assert from "node:assert/strict";
import test from "node:test";
import { handleAction, pairSlot, applyOverridesToEntries } from "./actions.js";
import { isDirectoryAdmin, mapPairDecisionIn } from "./access.js";
import { createMemoryStore } from "./store.js";

const admin = { $id: "admin-user", labels: ["admin"], email: "ops@example.com" };
const founder = { $id: "founder-user", labels: [], email: "jesussavedmina@gmail.com" };
const staff = { $id: "staff-user", labels: ["staff"], email: "staff@example.com" };
const outsider = { $id: "user-2", labels: [], email: "person@example.com" };

test("admin gate accepts labels, founder allowlist, and rejects outsiders", () => {
  assert.equal(isDirectoryAdmin(admin), true);
  assert.equal(isDirectoryAdmin(founder), true);
  assert.equal(isDirectoryAdmin(staff), true);
  assert.equal(isDirectoryAdmin(outsider), false);
  assert.equal(isDirectoryAdmin({ $id: "x", email: "admin@evil.example", labels: [] }), false);
});

test("pairSlot is stable for swapped slugs", () => {
  assert.equal(pairSlot("eva-pharma", "amoun"), pairSlot("Amoun", "EVA-Pharma"));
  assert.notEqual(pairSlot("eva-pharma", "amoun"), pairSlot("eva-pharma", "sanofi"));
});

test("outsiders cannot write admin actions, signed-in users can submit", async () => {
  const store = createMemoryStore();
  await assert.rejects(
    () => handleAction(store, "admin_merge_company_profiles", { source_slug: "a", target_slug: "b" }, outsider),
    /administrators or staff/,
  );
  await assert.rejects(
    () => handleAction(store, "submit_company_merge_request", { source_slug: "a", target_slug: "b" }, null),
    /Sign in/,
  );
  const submitted = await handleAction(
    store,
    "submit_company_merge_request",
    { p_source_slug: "eva-pharma", p_target_slug: "amoun", p_classification: "same_legal_entity", p_justification: "Same factory and registration group." },
    outsider,
  );
  assert.equal(submitted.ok, true);
  assert.equal(submitted.request.status, "pending");
  assert.equal(submitted.request.source_company_slug, "eva-pharma");
});

test("admin merge writes alias and merge_target overrides; official kinds are restricted", async () => {
  const store = createMemoryStore();
  const merged = await handleAction(
    store,
    "admin_merge_company_profiles",
    { p_source_slug: "eva-pharma-eg", p_target_slug: "eva-pharma" },
    admin,
  );
  assert.equal(merged.ok, true);
  const overrides = (await store.listOverridesBySlugs(["eva-pharma-eg", "eva-pharma"]));
  const alias = overrides.find((row) => row.company_slug === "eva-pharma-eg");
  const target = overrides.find((row) => row.company_slug === "eva-pharma");
  assert.equal(alias.override_kind, "alias");
  assert.equal(alias.canonical_slug, "eva-pharma");
  assert.equal(target.override_kind, "merge_target");
  const entries = applyOverridesToEntries(
    [
      { company_slug: "eva-pharma", display_name: "EVA Pharma" },
      { company_slug: "eva-pharma-eg", display_name: "EVA Pharma EG" },
      { company_slug: "amoun", display_name: "Amoun" },
    ],
    overrides,
  );
  assert.equal(entries.find((row) => row.company_slug === "eva-pharma").official_verified, true);
  assert.equal(entries.find((row) => row.company_slug === "eva-pharma-eg").official_verified, false);
  assert.equal(entries.find((row) => row.company_slug === "eva-pharma-eg").is_alias, true);
  assert.equal(entries.find((row) => row.company_slug === "amoun").official_verified, false);
});

test("rename override is official; hide is not and can be excluded", async () => {
  const store = createMemoryStore();
  await handleAction(
    store,
    "admin_upsert_company_directory_override",
    { p_company_slug: "eva-pharma", p_display_name: "EVA Pharma S.A.E.", p_is_hidden: false },
    founder,
  );
  await handleAction(
    store,
    "admin_upsert_company_directory_override",
    { p_company_slug: "ghost-co", p_is_hidden: true },
    staff,
  );
  const overrides = await store.listOverridesBySlugs(["eva-pharma", "ghost-co"]);
  const visible = applyOverridesToEntries(
    [
      { company_slug: "eva-pharma", display_name: "EVA Pharma" },
      { company_slug: "ghost-co", display_name: "Ghost" },
    ],
    overrides,
    { includeHidden: false },
  );
  assert.equal(visible.length, 1);
  assert.equal(visible[0].official_verified, true);
  assert.equal(visible[0].official_display_name, "EVA Pharma S.A.E.");
});

test("pair review maps UI decisions and undo removes the row", async () => {
  assert.equal(mapPairDecisionIn("not_duplicate"), "different");
  const store = createMemoryStore();
  await handleAction(
    store,
    "admin_review_company_pair",
    { p_left_slug: "amoun", p_right_slug: "amoun-pharma", p_decision: "not_duplicate" },
    admin,
  );
  const listed = await handleAction(store, "list_company_pair_reviews", { p_limit: 10 }, admin);
  assert.equal(listed.reviews[0].decision, "not_duplicate");
  await handleAction(
    store,
    "admin_undo_company_pair_review",
    { p_left_slug: "amoun-pharma", p_right_slug: "amoun" },
    admin,
  );
  const after = await handleAction(store, "list_company_pair_reviews", { p_limit: 10 }, admin);
  assert.equal(after.reviews.length, 0);
});

test("approving a merge request writes aliases; refuse does not", async () => {
  const store = createMemoryStore();
  const submitted = await handleAction(
    store,
    "submit_company_merge_request",
    { p_source_slug: "left-co", p_target_slug: "right-co", p_justification: "Shared manufacturing site documented in filings." },
    outsider,
  );
  const refused = await handleAction(
    store,
    "review_company_merge_request",
    { p_request_id: submitted.request.id, p_decision: "refuse", p_notes: "Not the same legal entity." },
    admin,
  );
  assert.equal(refused.request.status, "rejected");
  assert.equal((await store.listOverridesBySlugs(["left-co"])).length, 0);

  const second = await handleAction(
    store,
    "submit_company_merge_request",
    { p_source_slug: "left-co", p_target_slug: "right-co", p_justification: "Updated evidence after the previous refusal." },
    outsider,
  );
  const approved = await handleAction(
    store,
    "review_company_merge_request",
    { p_request_id: second.request.id, p_decision: "approve" },
    admin,
  );
  assert.equal(approved.request.status, "approved");
  const alias = await store.getOverrideBySlug("left-co");
  assert.equal(alias.override_kind, "alias");
  assert.equal(alias.canonical_slug, "right-co");
});

test("duplicate candidate list skips already reviewed pairs", async () => {
  const store = createMemoryStore();
  await handleAction(
    store,
    "admin_review_company_pair",
    { p_left_slug: "a-co", p_right_slug: "b-co", p_decision: "different" },
    admin,
  );
  const result = await handleAction(
    store,
    "list_company_duplicate_candidates",
    {
      candidates: [
        { left_slug: "a-co", right_slug: "b-co", score: 9 },
        { left_slug: "c-co", right_slug: "d-co", score: 8 },
      ],
    },
    admin,
  );
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].left_slug, "c-co");
});
