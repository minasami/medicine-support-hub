#!/usr/bin/env node
/**
 * B2B order-request pilot — Appwrite collection schema as code.
 * NOT RUN YET: creating these live needs owner approval. Dry-run by default.
 *
 *   node scripts/provision-b2b-collections.mjs            # prints the plan only (no network)
 *   APPWRITE_API_KEY=... node scripts/provision-b2b-collections.mjs --apply
 *
 * documentSecurity=true. Collection-level permissions are [] on both collections: NO client
 * create/read/update/delete. The `b2b-service` function (API key) is the only writer and sets
 * per-document read only (functions/b2b-service/src/access.js orderPermissions/buyerPermissions):
 *   - the buyer reads their own documents
 *   - the Management team (6a69695400002dade84d) and label:admin read everything
 *   - a company's Appwrite team reads its order requests only when the company profile is verified
 * Never `any`, `users` or `guests`.
 *
 * No seed rows. No prices: `agreed_value_egp` is entered by an admin after the company and
 * buyer agree directly; `commission_due_egp` = agreed × 0.02 is an internal ledger figure.
 *
 * Index audit (every listDocuments query in functions/b2b-service/src/store.js -> index used):
 *   buyers  user_id=                                      -> user_id
 *   buyers  status= order $createdAt desc                  -> status_created
 *   orders  buyer_id= order $createdAt desc                -> buyer_created
 *   orders  status= order $createdAt desc                  -> status_created
 *   orders  company_slug= order $createdAt desc            -> company_created
 *   orders  status=, company_slug= order $createdAt desc   -> status_company_created
 *   orders  order $createdAt desc (no filter)              -> built-in $createdAt index
 *   industry_company_profiles company_slug= (existing)     -> company_slug (already live)
 */
const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply");

const s = (key, size = 255, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const b = (key, def) => ({ key, type: "boolean", required: false, default: def });
const dt = (key, required = false) => ({ key, type: "datetime", required });
const int = (key, min, max, required = false) => ({ key, type: "integer", required, min, max });
const fl = (key, min, max) => ({ key, type: "double", required: false, min, max });

export const B2B_COLLECTIONS = [
  {
    id: "b2b_buyer_accounts", name: "B2B pilot – pharmacy / distributor registrations", permissions: [],
    attrs: [s("user_id", 36, true), s("buyer_type", 20, true), s("buyer_name", 160, true), s("licence_number", 64, true),
      s("phone", 32, true), s("city", 80, true), b("licence_declared", false), s("status", 20, true),
      s("reviewed_by", 36), dt("reviewed_at"), s("review_note", 500)],
    indexes: [["user_id", ["user_id"], "unique"], ["status_created", ["status", "$createdAt"]]],
  },
  {
    id: "b2b_order_requests", name: "B2B pilot – order requests forwarded to companies (no sale)", permissions: [],
    attrs: [s("buyer_id", 36, true), s("buyer_account_id", 36), s("buyer_type", 20, true), s("buyer_name", 160, true),
      s("buyer_licence", 64, true), s("buyer_phone", 32, true), s("buyer_city", 80, true), b("buyer_verified", false),
      s("company_slug", 120, true), s("company_name", 160, true), b("company_verified", false),
      s("product_name", 200, true), s("product_source", 20, true), s("product_canonical_id", 64),
      int("quantity", 1, 1000000, true), s("note", 500), s("status", 20, true),
      fl("agreed_value_egp", 0, 1000000000), fl("commission_rate", 0, 1), fl("commission_due_egp", 0, 1000000000),
      s("admin_note", 1000), s("updated_by", 36), b("email_admin_sent", false), b("email_company_sent", false)],
    indexes: [["buyer_created", ["buyer_id", "$createdAt"]], ["status_created", ["status", "$createdAt"]],
      ["company_created", ["company_slug", "$createdAt"]], ["status_company_created", ["status", "company_slug", "$createdAt"]]],
  },
];

async function main() {
  if (!APPLY) {
    console.log(JSON.stringify({ database: DB, dryRun: true, collections: B2B_COLLECTIONS }, null, 2));
    return;
  }
  const KEY = process.env.APPWRITE_API_KEY;
  if (!KEY) throw new Error("APPWRITE_API_KEY required for --apply");
  const { Client, Databases, Query } = await import("node-appwrite");
  const db = new Databases(
    new Client()
      .setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1")
      .setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0")
      .setKey(KEY),
  );
  for (const c of B2B_COLLECTIONS) {
    const perms = c.permissions;
    try {
      await db.getCollection(DB, c.id);
      // Re-assert [] so a previously over-permissive collection is tightened.
      await db.updateCollection(DB, c.id, c.name, perms, true, true);
      console.log("exists (permissions synced)", c.id, perms);
    } catch {
      await db.createCollection(DB, c.id, c.name, perms, true, true);
      console.log("created", c.id, perms);
    }
    const have = new Set((await db.listAttributes(DB, c.id, [Query.limit(100)])).attributes.map((a) => a.key));
    for (const a of c.attrs) {
      if (have.has(a.key)) continue;
      if (a.type === "string") await db.createStringAttribute(DB, c.id, a.key, a.size, !!a.required, a.required ? undefined : a.default, !!a.array);
      else if (a.type === "integer") await db.createIntegerAttribute(DB, c.id, a.key, !!a.required, a.min, a.max);
      else if (a.type === "double") await db.createFloatAttribute(DB, c.id, a.key, !!a.required, a.min, a.max);
      else if (a.type === "datetime") await db.createDatetimeAttribute(DB, c.id, a.key, !!a.required);
      else if (a.type === "boolean") await db.createBooleanAttribute(DB, c.id, a.key, !!a.required, a.default);
      console.log("+attr", c.id, a.key);
    }
    await new Promise((r) => setTimeout(r, 2000));
    for (const [key, attrs, type = "key"] of c.indexes) {
      try {
        await db.createIndex(DB, c.id, key, type, attrs);
        console.log("+index", c.id, key);
      } catch (e) {
        if (!/already exists/i.test(e.message || "")) console.warn("!index", c.id, key, e.message);
      }
    }
  }
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
