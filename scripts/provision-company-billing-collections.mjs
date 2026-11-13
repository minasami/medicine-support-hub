#!/usr/bin/env node
/**
 * Appwrite collections for manual company-listing billing.
 * Dry-run by default. Nothing is created until --apply.
 *
 *   node scripts/provision-company-billing-collections.mjs
 *   APPWRITE_API_KEY=... node scripts/provision-company-billing-collections.mjs --apply
 *
 * documentSecurity is on. Collection permissions are empty, so a signed-in user
 * cannot list another company's rows. The workspace function writes documents
 * and sets read("team:<company team id>") only. Payment does not grant update.
 * Documents are the only records this script creates.
 */
import { pathToFileURL } from "node:url";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply");

const s = (key, size, required = false) => ({ key, type: "string", size, required });
const b = (key, required = true) => ({ key, type: "boolean", required });
const n = (key, required = true) => ({ key, type: "integer", required, min: 0 });
const dt = (key, required = false) => ({ key, type: "datetime", required });

export const COMPANY_BILLING_COLLECTIONS = [
  {
    id: "company_subscriptions",
    name: "Company listing subscriptions",
    documentSecurity: true,
    permissions: [],
    attrs: [
      s("claim_id", 36, true),
      s("company_slug", 128, true),
      s("company_name", 256, true),
      s("company_team_id", 36, true),
      s("plan_code", 32, true),
      n("setup_fee"),
      n("monthly_fee"),
      s("currency", 3, true),
      b("vat_excluded"),
      dt("price_locked_until", true),
      n("product_limit"),
      s("status", 16, true),
      dt("started_at", true),
    ],
    indexes: [
      ["company_slug", ["company_slug"]],
      ["claim_id", ["claim_id"]],
      ["status", ["status"]],
    ],
  },
  {
    id: "company_invoices",
    name: "Company listing invoices",
    documentSecurity: true,
    permissions: [],
    attrs: [
      s("subscription_id", 36, true),
      s("claim_id", 36, true),
      s("company_slug", 128, true),
      s("company_name", 256, true),
      s("company_team_id", 36, true),
      s("invoice_number", 32, true),
      n("invoice_year"),
      n("invoice_seq"),
      s("kind", 16, true),
      s("period_start", 10, false),
      s("period_end", 10, false),
      n("amount"),
      s("currency", 3, true),
      s("status", 16, true),
      dt("issued_at"),
      dt("due_at"),
      dt("paid_at"),
      s("payment_reference", 160, false),
      s("notes", 1024, false),
      b("vat_excluded"),
    ],
    indexes: [
      ["invoice_number", ["invoice_number"], "unique"],
      ["invoice_year_seq", ["invoice_year", "invoice_seq"], "unique"],
      ["company_slug", ["company_slug"]],
      ["subscription_id", ["subscription_id"]],
      ["status", ["status"]],
      ["due_at", ["due_at"]],
    ],
  },
];

async function main() {
  if (!APPLY) {
    console.log(JSON.stringify({ database: DB, dryRun: true, collections: COMPANY_BILLING_COLLECTIONS }, null, 2));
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
  for (const collection of COMPANY_BILLING_COLLECTIONS) {
    try {
      await db.getCollection(DB, collection.id);
      await db.updateCollection(DB, collection.id, collection.name, collection.permissions, true, true);
      console.log("exists (permissions synced)", collection.id);
    } catch {
      await db.createCollection(DB, collection.id, collection.name, collection.permissions, true, true);
      console.log("created", collection.id);
    }
    const have = new Set((await db.listAttributes(DB, collection.id, [Query.limit(100)])).attributes.map((attr) => attr.key));
    for (const attr of collection.attrs) {
      if (have.has(attr.key)) continue;
      if (attr.type === "string") await db.createStringAttribute(DB, collection.id, attr.key, attr.size, !!attr.required);
      else if (attr.type === "integer") await db.createIntegerAttribute(DB, collection.id, attr.key, !!attr.required, attr.min);
      else if (attr.type === "datetime") await db.createDatetimeAttribute(DB, collection.id, attr.key, !!attr.required);
      else if (attr.type === "boolean") await db.createBooleanAttribute(DB, collection.id, attr.key, !!attr.required);
      console.log("+attr", collection.id, attr.key);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    for (const [keyName, attributes, type = "key"] of collection.indexes) {
      try {
        await db.createIndex(DB, collection.id, keyName, type, attributes);
        console.log("+index", collection.id, keyName);
      } catch (error) {
        if (!/already exists/i.test(error.message || "")) console.warn("!index", collection.id, keyName, error.message);
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
