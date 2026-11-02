#!/usr/bin/env node
/**
 * Services marketplace (Phase 1) — Appwrite collection schema as code.
 * NOT RUN YET: creating these live needs owner approval. Dry-run by default.
 *
 *   node scripts/provision-marketplace-collections.mjs            # prints the plan only
 *   APPWRITE_API_KEY=... node scripts/provision-marketplace-collections.mjs --apply
 *
 * documentSecurity=true. Collection-level permissions (mirrors COLLECTION_PERMISSIONS in
 * functions/marketplace-service/src/market-access.js and apps/web/src/lib/marketplace/rules.ts):
 *   - mkt_providers / mkt_requests / mkt_quotes / mkt_messages: NO client create/update. Written only by
 *     the `marketplace-service` function (API key), so clients can never write status, verified or suspended.
 *   - mkt_listings / mkt_reports / mkt_demand_signals: create("users") (no sensitive fields).
 * Document ACLs never grant client `update` on server-owned collections.
 */
const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply");

const s = (key, size = 255, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const b = (key, def) => ({ key, type: "boolean", required: false, default: def });

export const MARKETPLACE_COLLECTIONS = [
  {
    id: "mkt_providers", name: "Marketplace providers", create: [],
    attrs: [s("owner_id", 36, true), s("display_name", 120, true), s("bio", 1000), s("phone_public", 32), s("categories", 40, false, { array: true }),
      s("areas", 64, false, { array: true }), s("licence_number", 64), b("licence_declared", false), b("verified", false), b("active", true), b("suspended", false)],
    indexes: [["owner_id", ["owner_id"]], ["categories", ["categories"]]],
  },
  {
    id: "mkt_listings", name: "Marketplace service listings", create: ["users"],
    attrs: [s("provider_id", 36, true), s("owner_id", 36, true), s("category", 40, true), s("title", 120, true), s("description", 1000),
      { key: "price_from_egp", type: "double", required: false }, b("active", true)],
    indexes: [["provider_id", ["provider_id"]], ["category_active", ["category", "active"]]],
  },
  {
    id: "mkt_requests", name: "Marketplace service requests", create: [],
    attrs: [s("buyer_id", 36, true), s("category", 40, true), s("description", 1000, true), s("city", 64, true), s("area", 64),
      s("preferred_time", 40), s("status", 20, true), s("timeline", 4000), s("accepted_quote_id", 36), s("accepted_provider_user_id", 36)],
    indexes: [["buyer_id", ["buyer_id"]], ["category_status", ["category", "status"]]],
  },
  {
    id: "mkt_quotes", name: "Marketplace quotes", create: [],
    attrs: [s("request_id", 36, true), s("provider_id", 36, true), s("provider_user_id", 36, true), s("buyer_id", 36, true),
      { key: "price_egp", type: "double", required: true }, s("notes", 1000), { key: "valid_until", type: "datetime", required: true }, s("status", 20, true)],
    indexes: [["request_id", ["request_id"]], ["request_provider", ["request_id", "provider_user_id"]]],
  },
  {
    id: "mkt_messages", name: "Marketplace per-quote chat", create: [],
    attrs: [s("request_id", 36, true), s("quote_id", 36, true), s("sender_id", 36, true), s("message", 2000, true), { key: "timestamp", type: "datetime", required: true }],
    indexes: [["request_ts", ["request_id", "timestamp"]], ["quote_ts", ["quote_id", "timestamp"]]],
  },
  {
    id: "mkt_reports", name: "Marketplace reports", create: ["users"],
    attrs: [s("reporter_id", 36, true), s("target_type", 20, true), s("target_id", 36, true), s("reason", 500, true), s("status", 20, true)],
    indexes: [["status", ["status"]]],
  },
  {
    // Anonymous demand signals: category + normalized city + UTC day only. No user ids, no text.
    id: "mkt_demand_signals", name: "Marketplace demand signals", create: ["users"],
    attrs: [s("kind", 20, true), s("category", 40, true), s("area", 64, true), s("day", 10, true)],
    indexes: [["category_area", ["category", "area"]]],
  },
];

async function main() {
  if (!APPLY) {
    console.log(JSON.stringify({ database: DB, dryRun: true, collections: MARKETPLACE_COLLECTIONS }, null, 2));
    return;
  }
  const KEY = process.env.APPWRITE_API_KEY;
  if (!KEY) throw new Error("APPWRITE_API_KEY required for --apply");
  const { Client, Databases, Permission, Role, Query } = await import("node-appwrite");
  const db = new Databases(
    new Client()
      .setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1")
      .setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0")
      .setKey(KEY),
  );
  for (const c of MARKETPLACE_COLLECTIONS) {
    const perms = c.create.includes("users") ? [Permission.create(Role.users())] : [];
    try {
      await db.getCollection(DB, c.id);
      // Re-assert collection permissions so a previously over-permissive collection is tightened.
      await db.updateCollection(DB, c.id, c.name, perms, true, true);
      console.log("exists (permissions synced)", c.id, perms);
    } catch {
      await db.createCollection(DB, c.id, c.name, perms, true, true);
      console.log("created", c.id, perms);
    }
    const have = new Set((await db.listAttributes(DB, c.id, [Query.limit(100)])).attributes.map((a) => a.key));
    for (const a of c.attrs) {
      if (have.has(a.key)) continue;
      if (a.type === "string") await db.createStringAttribute(DB, c.id, a.key, a.size, !!a.required, a.default, !!a.array);
      else if (a.type === "double") await db.createFloatAttribute(DB, c.id, a.key, !!a.required);
      else if (a.type === "datetime") await db.createDatetimeAttribute(DB, c.id, a.key, !!a.required);
      else if (a.type === "boolean") await db.createBooleanAttribute(DB, c.id, a.key, !!a.required, a.default);
      console.log("+attr", c.id, a.key);
    }
    await new Promise((r) => setTimeout(r, 2000));
    for (const [key, attrs] of c.indexes) {
      try {
        await db.createIndex(DB, c.id, key, "key", attrs);
        console.log("+index", c.id, key);
      } catch (e) {
        if (!/already exists/i.test(e.message || "")) console.warn("!index", c.id, key, e.message);
      }
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
