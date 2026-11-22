#!/usr/bin/env node
/**
 * Schema-as-code for the Phase 1 connector collections.
 * Dry-run by default (prints the expected schema, no writes).
 *
 *   node scripts/provision-connector-collections.mjs
 *   APPWRITE_API_KEY=... node scripts/provision-connector-collections.mjs --verify
 *   APPWRITE_API_KEY=... node scripts/provision-connector-collections.mjs --apply
 *
 * documentSecurity=true. Collection permissions must be [] (function-only).
 * No public document read or write. The connector-service function is the only writer.
 * connector-availability may read via documents.read. No official/verified attributes.
 */
const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply");
const VERIFY = process.argv.includes("--verify");

const s = (key, size, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const b = (key, required = false) => ({ key, type: "boolean", required });
const dt = (key, required = false) => ({ key, type: "datetime", required });
const fl = (key, required = false) => ({ key, type: "double", required });
const en = (key, elements, required = true) => ({ key, type: "enum", elements, required });

export const CONNECTOR_COLLECTIONS = [
  {
    id: "connector_providers",
    name: "Connector providers",
    permissions: [],
    documentSecurity: true,
    attrs: [
      s("display_name", 200, true),
      en("role", ["pharmacy", "retailer", "warehouse", "distributor", "manufacturer"], true),
      s("licence_number", 80, true),
      b("licence_declared", true),
      s("city", 120, true),
      s("area", 120, false),
      fl("lat"),
      fl("lng"),
      s("contact_phone", 32),
      s("contact_whatsapp", 32),
      s("team_id", 36),
      s("company_id", 36),
      s("member_ids", 36, false, { array: true }),
      b("active", true),
      s("onboarded_by", 36, true),
      dt("onboarded_at", true),
    ],
    indexes: [
      ["active", ["active"]],
      ["role", ["role"]],
      ["city", ["city"]],
      ["team_id", ["team_id"]],
      ["active_city", ["active", "city"]],
    ],
  },
  {
    id: "connector_stock_lots",
    name: "Connector stock lots",
    permissions: [],
    documentSecurity: true,
    attrs: [
      s("provider_id", 36, true),
      s("medicine_id", 64),
      s("sku_label", 200, true),
      fl("quantity", true),
      dt("expiry"),
      fl("price"),
      fl("discount_percent"),
      en("product_class", ["medicine_rx", "medicine_non_rx", "fmcg"], true),
      dt("updated_at", true),
      s("updated_by", 36, true),
      b("active", true),
    ],
    indexes: [
      ["provider_id", ["provider_id"]],
      ["medicine_id", ["medicine_id"]],
      ["provider_medicine", ["provider_id", "medicine_id"]],
      ["active_medicine", ["active", "medicine_id"]],
      ["expiry", ["expiry"]],
      ["updated_at", ["updated_at"]],
    ],
  },
  {
    id: "connector_inquiries",
    name: "Connector inquiries",
    permissions: [],
    documentSecurity: true,
    attrs: [
      s("requester_id", 36, true),
      s("provider_id", 36, true),
      en("buyer_type", ["b2c", "b2b"], true),
      s("items_json", 8000, true),
      s("filters_json", 2000),
      s("message", 2000),
      en("status", ["sent", "seen", "closed"], true),
      s("medicine_id", 64),
    ],
    indexes: [
      ["requester_id", ["requester_id"]],
      ["provider_id", ["provider_id"]],
      ["status", ["status"]],
      ["provider_status", ["provider_id", "status"]],
      ["requester_status", ["requester_id", "status"]],
    ],
  },
];

function indexCovers(existing, attributes) {
  const wanted = attributes.join("\0");
  return (existing || []).some((idx) => (idx.attributes || []).join("\0") === wanted);
}

function emptyPermissions(collection) {
  const perms = collection.$permissions || collection.permissions || [];
  return Array.isArray(perms) && perms.length === 0;
}

async function connect() {
  const KEY = process.env.APPWRITE_API_KEY;
  if (!KEY) throw new Error("APPWRITE_API_KEY required for --verify or --apply");
  const { Client, Databases, Query } = await import("node-appwrite");
  return {
    Query,
    db: new Databases(
      new Client()
        .setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1")
        .setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0")
        .setKey(KEY),
    ),
  };
}

async function inspect(db, Query, spec) {
  const collection = await db.getCollection(DB, spec.id);
  const attrs = (await db.listAttributes(DB, spec.id, [Query.limit(100)])).attributes || [];
  let indexes = [];
  try {
    indexes = (await db.listIndexes(DB, spec.id)).indexes || [];
  } catch {
    indexes = [];
  }
  const have = new Set(attrs.map((row) => row.key));
  const problems = [];
  if (collection.documentSecurity !== true) problems.push("documentSecurity is not true");
  if (!emptyPermissions(collection)) problems.push("collection permissions are not empty");
  if (collection.enabled === false) problems.push("collection is disabled");
  for (const attr of spec.attrs) {
    if (!have.has(attr.key)) problems.push(`missing attribute ${attr.key}`);
  }
  for (const [key, attributes] of spec.indexes) {
    if (!indexCovers(indexes, attributes) && !indexes.some((idx) => idx.key === key)) {
      problems.push(`missing index covering ${attributes.join(",")}`);
    }
  }
  return { collection, problems };
}

async function applyOne(db, Query, spec) {
  const perms = [];
  try {
    await db.getCollection(DB, spec.id);
    await db.updateCollection(DB, spec.id, spec.name, perms, true, true);
    console.log("exists (permissions synced)", spec.id, perms);
  } catch {
    await db.createCollection(DB, spec.id, spec.name, perms, true, true);
    console.log("created", spec.id, perms);
  }
  const have = new Set((await db.listAttributes(DB, spec.id, [Query.limit(100)])).attributes.map((row) => row.key));
  for (const attr of spec.attrs) {
    if (have.has(attr.key)) continue;
    if (attr.type === "string") {
      await db.createStringAttribute(DB, spec.id, attr.key, attr.size, !!attr.required, attr.required ? undefined : attr.default, !!attr.array);
    } else if (attr.type === "double") {
      await db.createFloatAttribute(DB, spec.id, attr.key, !!attr.required);
    } else if (attr.type === "datetime") {
      await db.createDatetimeAttribute(DB, spec.id, attr.key, !!attr.required);
    } else if (attr.type === "boolean") {
      await db.createBooleanAttribute(DB, spec.id, attr.key, !!attr.required);
    } else if (attr.type === "enum") {
      await db.createEnumAttribute(DB, spec.id, attr.key, attr.elements, !!attr.required);
    }
    console.log("+attr", spec.id, attr.key);
  }
  await new Promise((resolve) => setTimeout(resolve, 2000));
  for (const [key, attributes, type = "key"] of spec.indexes) {
    try {
      await db.createIndex(DB, spec.id, key, type, attributes);
      console.log("+index", spec.id, key);
    } catch (error) {
      if (!/already exists/i.test(error.message || "")) console.warn("!index", spec.id, key, error.message);
    }
  }
}

async function main() {
  if (!APPLY && !VERIFY) {
    console.log(JSON.stringify({ database: DB, dryRun: true, collections: CONNECTOR_COLLECTIONS }, null, 2));
    return;
  }
  const { db, Query } = await connect();
  if (VERIFY && !APPLY) {
    let failed = false;
    for (const spec of CONNECTOR_COLLECTIONS) {
      try {
        const { problems } = await inspect(db, Query, spec);
        if (problems.length) {
          failed = true;
          console.error("MISMATCH", spec.id, problems);
        } else {
          console.log("ok", spec.id, "documentSecurity=true permissions=[]");
        }
      } catch (error) {
        failed = true;
        console.error("MISSING", spec.id, error.message);
      }
    }
    if (failed) process.exit(1);
    return;
  }
  for (const spec of CONNECTOR_COLLECTIONS) {
    await applyOne(db, Query, spec);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
