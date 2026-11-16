import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateCompaniesFromMedicines,
  applyApprovedDirectoryOverrides,
  mergeOfficialCompanyProfiles,
  pageCompanyDirectory,
  suggestCompanyDuplicateCandidates,
} from "./company-directory.ts";

const medicines = [
  {
    canonical_id: 1,
    name_en: "Amoxil 500mg",
    scientific_name: "Amoxicillin",
    manufacturer: "EVA Pharma",
    drug_class: "Antibiotic",
    category: "Prescription",
    current_price_egp: 40,
  },
  {
    canonical_id: 2,
    name_en: "Amoxil 250mg",
    scientific_name: "Amoxicillin",
    manufacturer: "EVA Pharma",
    drug_class: "Antibiotic",
    category: "Prescription",
    current_price_egp: 25,
  },
  {
    canonical_id: 3,
    name_en: "Pain Relief",
    scientific_name: "Paracetamol",
    manufacturer: "Amoun Pharmaceutical Co.",
    drug_class: "Analgesic",
    category: "OTC Medicine",
    current_price_egp: 15,
  },
];

test("aggregates catalog manufacturers into directory rows without a Supabase path", () => {
  const rows = aggregateCompaniesFromMedicines(medicines);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].company_slug, "eva-pharma");
  assert.equal(rows[0].company_name, "EVA Pharma");
  assert.equal(rows[0].product_count, 2);
  assert.equal(rows[0].prescription_product_count, 2);
  assert.equal(rows[0].generic_count, 1);
  assert.equal(rows[0].min_price, 25);
  assert.equal(rows[0].max_price, 40);
  assert.equal(rows[0].source_name, "Egyptian National Medicine Database");
  assert.deepEqual(rows[0].dataset_metadata, { portfolioImported: true, relationshipRoles: ["manufacturer"] });
  assert.equal(rows[0].official_verified, false);
  assert.equal(rows[0].official_display_name, null);
  assert.equal(rows[0].official_company_type, null);
  assert.equal(rows[0].official_description, null);
  assert.equal(rows[0].official_logo_url, null);
  assert.equal(rows[0].official_country, null);
  assert.equal(rows[0].official_city, null);
  assert.equal(rows[0].official_therapeutic_areas, null);
  assert.equal(rows[0].official_product_categories, null);
  assert.equal(rows[0].official_capabilities, null);
  assert.equal(rows[1].company_slug, "amoun-pharmaceutical-co");
  assert.equal(rows[1].product_count, 1);
  assert.equal(rows[1].prescription_product_count, 0);
  const source = [
    ...Object.values({ aggregateCompaniesFromMedicines, pageCompanyDirectory, mergeOfficialCompanyProfiles }).map((fn) => String(fn)),
  ].join("\n");
  assert.equal(source.toLowerCase().includes("supabase"), false);
});

test("skips blank, unknown, and n/a manufacturer labels", () => {
  const rows = aggregateCompaniesFromMedicines([
    { name_en: "Orphan", manufacturer: "n/a" },
    { name_en: "Orphan 2", manufacturer: "Unknown" },
    { name_en: "Orphan 3", manufacturer: "A" },
    { name_en: "Kept", manufacturer: "Sanofi" },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].company_slug, "sanofi");
});

test("pages and searches only company name and slug, and stamps total_count", () => {
  const all = aggregateCompaniesFromMedicines(medicines);
  const page = pageCompanyDirectory(all, { limit: 1, offset: 0 });
  assert.equal(page.length, 1);
  assert.equal(page[0].company_slug, "eva-pharma");
  assert.equal(page[0].total_count, 2);
  assert.equal(page[0].id, "eva-pharma");
  const next = pageCompanyDirectory(all, { limit: 1, offset: 1 });
  assert.equal(next[0].company_slug, "amoun-pharmaceutical-co");
  assert.equal(next[0].total_count, 2);
  const found = pageCompanyDirectory(all, { query: "amoun", limit: 10, offset: 0 });
  assert.equal(found.length, 1);
  assert.equal(found[0].company_slug, "amoun-pharmaceutical-co");
  assert.equal(found[0].total_count, 1);
  const bySlug = pageCompanyDirectory(all, { query: "eva-pharma" });
  assert.equal(bySlug.length, 1);
  // The previous interceptor did not search medicine or generic names.
  const miss = pageCompanyDirectory(all, { query: "Paracetamol" });
  assert.equal(miss.length, 0);
});

test("industry profiles do not mark a company official without an approved override", () => {
  const rows = pageCompanyDirectory(aggregateCompaniesFromMedicines(medicines), { limit: 10 });
  const skipped = mergeOfficialCompanyProfiles(rows, [
    {
      id: "prof_1",
      company_slug: "eva-pharma",
      display_name: "EVA Pharma S.A.E.",
      company_type: "pharma_company",
      description: "Verified official profile",
      website_url: "https://www.evapharma.com",
      logo_url: "https://example.com/eva.png",
      country: "Egypt",
      city: "Cairo",
      full_address: "",
      contact_email: "",
      mobile_phone: "",
      whatsapp_phone: "",
      whatsapp_same_as_mobile: false,
      therapeutic_areas: ["Infectious disease"],
      product_categories: ["Antibiotics"],
      capabilities: ["Manufacturing"],
      services: [],
      differentiators: "",
      support_programs: [],
      verification_status: "verified",
      is_public: true,
    },
  ]);
  assert.equal(skipped[0].official_verified, false);
  assert.equal(skipped[0].official_display_name, null);
  assert.equal(skipped[0].official_logo_url, null);
  const governed = applyApprovedDirectoryOverrides(rows, [
    { company_slug: "eva-pharma", canonical_slug: "eva-pharma", override_kind: "rename", display_name: "EVA Pharma S.A.E." },
  ]);
  assert.equal(governed[0].official_verified, true);
  assert.equal(governed[0].official_display_name, "EVA Pharma S.A.E.");
  assert.equal(governed[1].official_verified, false);
  const merged = mergeOfficialCompanyProfiles(governed, [
    {
      company_slug: "eva-pharma",
      display_name: "EVA Pharma S.A.E.",
      company_type: "pharma_company",
      description: "Verified official profile",
      logo_url: "https://example.com/eva.png",
      country: "Egypt",
      city: "Cairo",
      therapeutic_areas: ["Infectious disease"],
      product_categories: ["Antibiotics"],
      capabilities: ["Manufacturing"],
    },
    {
      company_slug: "amoun-pharmaceutical-co",
      display_name: "Should not appear",
      company_type: "pharma_company",
      description: "No override",
      logo_url: "https://example.com/amoun.png",
      country: "Egypt",
      city: "Cairo",
      therapeutic_areas: [],
      product_categories: [],
      capabilities: [],
    },
  ]);
  assert.equal(merged[0].official_display_name, "EVA Pharma S.A.E.");
  assert.equal(merged[0].official_description, "Verified official profile");
  assert.equal(merged[0].official_logo_url, "https://example.com/eva.png");
  assert.equal(merged[0].official_company_type, "pharma_company");
  assert.equal(merged[0].official_verified, true);
  assert.equal(merged[1].official_verified, false);
  assert.equal(merged[1].official_display_name, null);
  assert.equal(merged[1].official_description, null);
  assert.equal(merged[1].official_logo_url, null);
  assert.equal(merged[1].official_company_type, null);
});

test("hide aliases stay unofficial and hidden rows can be excluded", () => {
  const rows = pageCompanyDirectory(aggregateCompaniesFromMedicines(medicines), { limit: 10 });
  const hidden = applyApprovedDirectoryOverrides(rows, [
    { company_slug: "amoun-pharmaceutical-co", canonical_slug: "amoun-pharmaceutical-co", override_kind: "hide" },
    { company_slug: "eva-pharma", canonical_slug: "eva-group", override_kind: "alias" },
  ], { includeHidden: false });
  assert.equal(hidden.some((row) => row.company_slug === "amoun-pharmaceutical-co"), false);
  const eva = hidden.find((row) => row.company_slug === "eva-pharma");
  assert.equal(eva?.official_verified, false);
  assert.equal(eva?.is_alias, true);
  assert.equal(eva?.canonical_company_slug, "eva-group");
});

test("catalog-only directory entries stay unverified and do not invent official fields", () => {
  const rows = aggregateCompaniesFromMedicines(medicines);
  for (const row of rows) {
    assert.equal(row.official_verified, false);
    assert.equal(row.official_display_name, null);
    assert.equal(row.official_company_type, null);
    assert.equal(row.official_description, null);
    assert.equal(row.official_logo_url, null);
    assert.equal(row.official_country, null);
    assert.equal(row.official_city, null);
    const blob = JSON.stringify(row);
    assert.equal(blob.includes("Pharmaceutical Entity"), false);
    assert.equal(blob.includes("profiled pharmaceutical manufacturer"), false);
    assert.equal(blob.includes("\"Cairo\""), false);
  }
  const paged = pageCompanyDirectory(rows, { limit: 10 });
  for (const row of paged) {
    assert.equal(row.official_verified, false);
    assert.equal(row.official_description, null);
  }
});

test("suggests compact-name duplicates from catalog rows only", () => {
  const rows = aggregateCompaniesFromMedicines([
    ...medicines,
    { name_en: "Extra", manufacturer: "EVA Pharma Egypt", current_price_egp: 10, category: "OTC Medicine" },
  ]);
  const found = suggestCompanyDuplicateCandidates(rows, { limit: 10 });
  assert.equal(found.some((row) => row.left_slug.includes("eva") && row.right_slug.includes("eva")), true);
  assert.equal(found.every((row) => row.left_slug !== row.right_slug), true);
});
