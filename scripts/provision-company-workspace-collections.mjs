#!/usr/bin/env node
/**
 * Company workspace collections on Appwrite.
 * Dry-run by default. Apply only with an API key:
 *
 *   node scripts/provision-company-workspace-collections.mjs
 *   APPWRITE_API_KEY=... node scripts/provision-company-workspace-collections.mjs --apply
 *
 * documentSecurity is on for every collection. Guests can read the three public
 * collections (verified profiles, published products, company links). They cannot
 * create, update, or delete. Pending products and membership rows have no
 * collection permission: the function sets team read on each document.
 *
 * Appwrite permissions are not per attribute. product_limit, verification
 * status, and membership roles therefore live on documents the team can read
 * and cannot update. Limited profile edits go through provision-company-workspace,
 * which drops those fields. The API key is the only writer.
 *
 * The starter cap is the product_limit default (50). Rejected and withdrawn
 * products are not an open identity, so identity_slot changes when a row closes
 * and the unique index does not block a later submission.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply");

const s = (key, size = 255, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const b = (key, def = false) => ({ key, type: "boolean", required: false, default: def });
const int = (key, min, max, def) => ({ key, type: "integer", required: false, min, max, default: def });

export const STARTER_PRODUCT_LIMIT = 50;

export const COMPANY_WORKSPACE_COLLECTIONS = [
  {
    id: "industry_company_profiles",
    name: "Industry company profiles",
    permissions: ['read("any")'],
    attrs: [
      s("company_slug", 128, true),
      s("display_name", 256, true),
      s("company_type", 64, true),
      s("description", 5000),
      s("website_url", 512),
      s("logo_url", 512),
      s("country", 80),
      s("city", 80),
      s("full_address", 300),
      s("contact_email", 256),
      s("mobile_phone", 32),
      s("whatsapp_phone", 32),
      b("whatsapp_same_as_mobile", false),
      // Opt-in: publish mobile/WhatsApp on the public company page. Default false = hidden.
      b("publish_contact_phones", false),
      s("therapeutic_areas", 2000),
      s("product_categories", 2000),
      s("capabilities", 2000),
      s("services", 2000),
      s("differentiators", 2000),
      s("support_programs", 2000),
      s("verification_status", 32, true),
      b("is_public", false),
      s("verified_at", 40),
      s("organization_id", 36, true),
      s("team_id", 36, true),
      int("product_limit", 1, 100000, STARTER_PRODUCT_LIMIT),
    ],
    indexes: [
      ["company_slug", ["company_slug"], "unique"],
      ["organization_id", ["organization_id"]],
      ["verified_public", ["verification_status", "is_public"]],
    ],
  },
  {
    id: "organization_members",
    name: "Company workspace members",
    permissions: [],
    attrs: [
      s("organization_id", 36, true),
      s("team_id", 36, true),
      s("external_user_id", 256, true),
      s("email", 256),
      s("role", 64, true),
      b("is_active", true),
      s("profile_id", 36),
      s("company_slug", 128),
    ],
    indexes: [
      ["org_user", ["organization_id", "external_user_id"], "unique"],
      ["external_user_id", ["external_user_id"]],
      ["email", ["email"]],
      ["organization_id", ["organization_id"]],
    ],
  },
  {
    id: "company_workspace_products",
    name: "Company workspace products",
    permissions: [],
    attrs: [
      s("profile_id", 36, true),
      s("organization_id", 36, true),
      s("company_slug", 128, true),
      s("company_name", 256),
      s("brand_name_en", 200, true),
      s("brand_name_ar", 200),
      s("scientific_name", 300, true),
      s("strength", 80, true),
      s("dosage_form", 80, true),
      s("pack_size", 80, true),
      s("eda_registration_number", 64),
      s("image_url", 500),
      s("identity_key", 768, true),
      s("identity_slot", 768, true),
      s("status", 32, true),
      s("submitted_by_external", 256),
      s("reviewed_by", 256),
      s("reviewed_at", 40),
      s("review_notes", 2000),
      int("canonical_id", 1, Number.MAX_SAFE_INTEGER),
      s("canonical_key", 900),
    ],
    indexes: [
      ["product_identity", ["identity_slot"], "unique"],
      ["profile_status", ["profile_id", "status"]],
      ["status_created", ["status", "$createdAt"]],
      ["canonical_id", ["canonical_id"]],
    ],
  },
  {
    id: "company_verified_medicine_products",
    name: "Published company medicine products",
    permissions: ['read("any")'],
    attrs: [
      s("contribution_id", 36, true),
      s("profile_id", 36, true),
      s("organization_id", 36),
      s("company_slug", 128, true),
      int("canonical_id", 1, Number.MAX_SAFE_INTEGER),
      s("canonical_key", 900),
      s("commercial_name_en", 200, true),
      s("commercial_name_ar", 200),
      s("scientific_name", 300),
      s("manufacturer", 256),
      s("route", 80),
      s("image_url", 500),
      s("product_url", 180),
      s("product_code", 80),
      s("registration_reference", 64),
      s("strength", 80),
      s("dosage_form", 80),
      s("pack_size", 80),
      s("source_name", 256),
      s("status", 32, true),
      s("approved_by", 256),
      s("approved_at", 40),
    ],
    indexes: [
      ["contribution_id", ["contribution_id"], "unique"],
      ["canonical_id", ["canonical_id"]],
      ["company_slug", ["company_slug"]],
    ],
  },
  {
    // Appwrite collection ids are at most 36 characters. The previous id
    // medicine_product_company_relationships is 38 characters and cannot be created.
    id: "medicine_company_relationships",
    name: "Medicine product company links",
    permissions: ['read("any")'],
    attrs: [
      int("canonical_id", 1, Number.MAX_SAFE_INTEGER),
      s("company_name", 180, true),
      s("company_slug", 128, true),
      s("relationship_role", 32, true),
      int("relationship_position", 1, 100),
      s("source_manufacturer_label", 180),
      s("relationship_basis", 64),
      s("product_name", 200),
      s("name_ar", 200),
      s("manufacturer", 180),
    ],
    indexes: [
      ["rel_identity", ["canonical_id", "company_slug", "relationship_role"], "unique"],
      ["company_slug", ["company_slug"]],
    ],
  },
];

async function ensureCollection(db, Query, collection) {
  try {
    await db.getCollection(DB, collection.id);
    await db.updateCollection(DB, collection.id, collection.name, collection.permissions, true, true);
    console.log("exists", collection.id, collection.permissions);
  } catch {
    await db.createCollection(DB, collection.id, collection.name, collection.permissions, true, true);
    console.log("created", collection.id, collection.permissions);
  }
  const have = new Set((await db.listAttributes(DB, collection.id, [Query.limit(100)])).attributes.map((attr) => attr.key));
  for (const attr of collection.attrs) {
    if (have.has(attr.key)) continue;
    if (attr.type === "string") {
      await db.createStringAttribute(DB, collection.id, attr.key, attr.size, !!attr.required, attr.required ? undefined : attr.default, !!attr.array);
    } else if (attr.type === "integer") {
      await db.createIntegerAttribute(DB, collection.id, attr.key, !!attr.required, attr.min, attr.max, attr.default);
    } else if (attr.type === "boolean") {
      await db.createBooleanAttribute(DB, collection.id, attr.key, !!attr.required, attr.default);
    }
    console.log("+attr", collection.id, attr.key);
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
  for (const [key, attributes, type = "key"] of collection.indexes) {
    try {
      await db.createIndex(DB, collection.id, key, type, attributes);
      console.log("+index", collection.id, key);
    } catch (error) {
      if (!/already exists/i.test(error.message || "")) console.warn("!index", collection.id, key, error.message);
    }
  }
}

async function main() {
  if (!APPLY) {
    console.log(JSON.stringify({
      database: DB,
      dryRun: true,
      starterProductLimit: STARTER_PRODUCT_LIMIT,
      collections: COMPANY_WORKSPACE_COLLECTIONS,
      notes: [
        "The company team id comes from companyBillingTeamId() (c + slug + hash), the same id company billing uses. Approval adds role company_admin and keeps an existing member role.",
        "Bucket company_claim_proofs stays as-is. Do not grant guest read.",
        "Function variables: RESEND_API_KEY, COMPANY_APPROVAL_FROM_EMAIL, COMPANY_CLAIM_REVIEWER_EMAIL, PUBLIC_SITE_URL, CLAIM_REVIEWER_USER_IDS. APPWRITE_API_KEY is only the fallback when x-appwrite-key is absent.",
      ],
    }, null, 2));
    return;
  }
  const key = process.env.APPWRITE_API_KEY;
  if (!key) throw new Error("APPWRITE_API_KEY required for --apply");
  const { Client, Databases, Query } = await import("node-appwrite");
  const db = new Databases(
    new Client()
      .setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1")
      .setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0")
      .setKey(key),
  );
  for (const collection of COMPANY_WORKSPACE_COLLECTIONS) {
    await ensureCollection(db, Query, collection);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
