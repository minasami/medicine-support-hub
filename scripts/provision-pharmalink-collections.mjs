#!/usr/bin/env node
/**
 * Pharmalink (P1) — Appwrite collection schema as code.
 * NOT RUN YET: creating these live needs owner approval. Dry-run by default.
 *
 *   node scripts/provision-pharmalink-collections.mjs            # prints the plan only
 *   APPWRITE_API_KEY=... node scripts/provision-pharmalink-collections.mjs --apply
 *
 * documentSecurity=true. Collection-level permissions mirror COLLECTION_PERMISSIONS in
 * functions/pharmalink-service/src/pl-access.js: NO client create/update/delete on any pl_* collection.
 * `pharmalink-service` (API key) is the only writer. Field sets follow the live Supabase /jobs schema
 * (supabase/migrations/20260716190000_pharma_professional_network.sql) and the #298 AWS model.
 * Placement data (hired_at, hire_confirmed_by_candidate, commission_terms_ref) lives on pl_applications.
 * P1 stores commission terms only; nothing is invoiced or charged.
 */
const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply");

const s = (key, size = 255, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const b = (key, def) => ({ key, type: "boolean", required: false, default: def });
const dt = (key, required = false) => ({ key, type: "datetime", required });
const int = (key, min, max) => ({ key, type: "integer", required: false, min, max });

/** Owner default (3 Nov 2026): 15% of the first month's salary. Flat fee only via admin. */
export const DEFAULT_COMMISSION_TERMS_JSON = JSON.stringify({ type: "percent_first_month", rate: 15 });

/*
 * Index audit (listDocuments queries in functions/pharmalink-service/src/main.js):
 *   onboarding  requester_id=, status=      -> requester_status
 *   onboarding  status= order $createdAt    -> status_created
 *   companies   domain=                      -> domain (unique)
 *   recruiters  user_id=, company_id=, status= -> user_company_status
 *   profiles    user_id=                     -> user_id (unique)
 *   applications job_id=, company_id=        -> job_company ; uniqueness enforced by deterministic id + job_applicant unique index
 */
export const PHARMALINK_COLLECTIONS = [
  {
    id: "pl_companies", name: "MedS Hub Jobs – companies", create: [],
    attrs: [s("name", 160, true), s("domain", 253, true), s("status", 20, true), s("commission_terms", 200, false, { default: DEFAULT_COMMISSION_TERMS_JSON }),
      b("posting_paused", false), s("onboarding_request_id", 36), s("approved_by", 36)],
    indexes: [["domain", ["domain"], "unique"]],
  },
  {
    id: "pl_recruiters", name: "MedS Hub Jobs – recruiter grants", create: [],
    attrs: [s("user_id", 36, true), s("company_id", 36, true), s("role", 20, true), s("status", 20, true), s("granted_by", 36)],
    indexes: [["user_company_status", ["user_id", "company_id", "status"]], ["company_id", ["company_id"]]],
  },
  {
    id: "pl_onboarding_requests", name: "MedS Hub Jobs – employer onboarding requests", create: [],
    attrs: [s("requester_id", 36, true), s("contact_email", 254, true), s("company_name", 160, true), s("company_domain", 253, true),
      s("documents", 64, false, { array: true }), s("notes", 1000), s("status", 20, true), s("checks", 4000), b("checks_passed", false), b("held", false), s("flag_reasons", 40, false, { array: true }),
      s("decided_by", 36), s("decision_reason", 500), s("company_id", 36)],
    indexes: [["requester_status", ["requester_id", "status"]], ["status_created", ["status", "$createdAt"]]],
  },
  {
    id: "pl_jobs", name: "MedS Hub Jobs – jobs", create: [],
    attrs: [s("company_id", 36, true), s("company_name", 160, true), s("posted_by", 36, true), s("title", 200, true), s("description", 20000, true),
      s("requirements", 5000), s("employment_type", 20, true), s("workplace_type", 20, true), s("city", 64), s("country", 64),
      s("skills", 48, false, { array: true }), s("status", 20, true), dt("published_at"), dt("closes_at"),
      // P3
      int("min_years_experience", 0, 50), b("held", false), s("flag_reasons", 40, false, { array: true })],
    indexes: [["company_status", ["company_id", "status"]], ["status_published", ["status", "published_at"]], ["company_published", ["company_id", "published_at"]]],
  },
  {
    id: "pl_applications", name: "MedS Hub Jobs – applications", create: [],
    attrs: [s("job_id", 36, true), s("company_id", 36, true), s("applicant_id", 36, true), s("profile_id", 36, true), s("cover_note", 5000),
      s("status", 20, true), s("reviewed_by", 36),
      // placement data (P1: data only, no charging)
      dt("hired_at"), b("hire_confirmed_by_candidate", false), dt("hire_confirmed_at"), s("commission_terms_ref", 500),
      // P3: factual fit signals (JSON), application time (list order), referral, spam hold
      s("fit", 2000), dt("applied_at"), s("referred_by", 36), b("held", false), s("flag_reasons", 40, false, { array: true }),
      // P4: time of the last recruiter status change (SLA nudges + weekly digests). Optional; written only when P4 is on.
      dt("status_changed_at")],
    indexes: [["job_applicant", ["job_id", "applicant_id"], "unique"], ["job_company", ["job_id", "company_id"]], ["applicant_id", ["applicant_id"]], ["job_applied", ["job_id", "applied_at"]], ["applicant_applied", ["applicant_id", "applied_at"]], ["job_company_applied", ["job_id", "company_id", "applied_at"]],
      // P4
      ["status_changed", ["status", "status_changed_at"]], ["status_changed_at", ["status_changed_at"]], ["applied_at", ["applied_at"]]],
  },
  {
    id: "pl_profiles", name: "MedS Hub Jobs – candidate profiles", create: [],
    attrs: [s("user_id", 36, true), s("full_name", 120, true), s("headline", 160), s("professional_type", 40, true), s("summary", 2000),
      s("city", 64), s("country", 64), int("years_experience", 0, 70), s("skills", 48, false, { array: true }), b("open_to_work", false),
      s("visibility", 10, true), s("verification_status", 20, true), b("status_alerts", true),
      // P3: licence_status none|submitted|confirmed_by_admin|rejected (never "verified")
      b("job_suggestions", true), s("licence_status", 20, false, { default: "none" })],
    indexes: [["user_id", ["user_id"], "unique"], ["open_to_work", ["open_to_work"]]],
  },
  {
    id: "pl_audit", name: "MedS Hub Jobs – audit log", create: [],
    attrs: [s("actor_id", 36, true), s("action", 64, true), s("target_type", 32, true), s("target_id", 36, true), s("company_id", 36), s("detail", 4000), dt("at", true)],
    indexes: [["target", ["target_type", "target_id"]], ["company_at", ["company_id", "at"]]],
  },
  {
    // Contribution points (P1 data model). Never negative; never sorted on in any list; never read for roles.
    id: "pl_points_ledger", name: "MedS Hub Jobs – contribution points ledger", create: [],
    attrs: [s("user_id", 36, true), s("action", 64, true), s("ref_id", 36, true), int("points", 0, 1000), s("status", 20, true), s("reason", 1000, true), s("granted_by", 36), dt("created_at", true)],
    indexes: [["user_created", ["user_id", "created_at"]], ["user_status", ["user_id", "status"]]],
  },
  {
    id: "pl_experience_confirmations", name: "MedS Hub Jobs – colleague experience confirmations", create: [],
    attrs: [s("confirmer_id", 36, true), s("subject_id", 36, true), s("company_name", 160), s("role_title", 120), s("period", 64), s("status", 20, true), b("mutual", false), b("by_employer", false), s("reviewed_by", 36), dt("created_at", true)],
    indexes: [["pair_created", ["confirmer_id", "subject_id", "created_at"]], ["status", ["status"]]],
  },
  {
    // P2: dedupe state for notifications (deterministic document ids). Server key only.
    id: "pl_notification_state", name: "MedS Hub Jobs – notification dedupe state", create: [],
    attrs: [s("kind", 40, true), s("ref_id", 36, true), s("detail", 64), dt("claimed_at", true)],
    indexes: [["kind_ref", ["kind", "ref_id"]]],
  },
  {
    // P3: admin review queue — licences, evidence-backed strengths, point disputes, spam/duplicate flags.
    id: "pl_review_items", name: "MedS Hub Jobs – admin review items", create: [],
    attrs: [s("kind", 20, true), s("subject_id", 36, true), s("ref_id", 36, true), s("payload", 4000), s("result", 20), s("status", 20, true), s("reviewed_by", 36), dt("created_at", true)],
    indexes: [["status_kind_created", ["status", "kind", "created_at"]], ["ref_id", ["ref_id"]], ["status_created", ["status", "created_at"]]],
  },
  {
    // P4: candidate saved searches. Public job fields only; owner-only document permissions; soft delete.
    id: "pl_saved_searches", name: "MedS Hub Jobs – saved searches", create: [],
    attrs: [s("user_id", 36, true), s("name", 80, true), s("keywords", 48, false, { array: true }), s("city", 64), s("employment_type", 20), s("workplace_type", 20),
      b("alerts", false), s("status", 20, true), dt("created_at", true)],
    indexes: [["user_status", ["user_id", "status"]], ["alerts_status", ["alerts", "status"]], ["user_created", ["user_id", "created_at"]], ["user_status_created", ["user_id", "status", "created_at"]]],
  },
];

/**
 * P2: attributes added to collections this script does NOT own. Attributes only: the collection's
 * permissions are never changed, and nothing is created if the collection is missing.
 */
export const PHARMALINK_EXTRA_ATTRS = [
  // Optional "jobs" interest on careers alert opt-ins (new-job digest). Absent = careers updates only.
  { collection: "careers_alert_optins", attrs: [s("interests", 16, false, { array: true })] },
];

async function main() {
  if (!APPLY) {
    console.log(JSON.stringify({ database: DB, dryRun: true, collections: PHARMALINK_COLLECTIONS, extraAttrs: PHARMALINK_EXTRA_ATTRS }, null, 2));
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
  for (const c of PHARMALINK_COLLECTIONS) {
    const perms = [];
    try {
      await db.getCollection(DB, c.id);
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
  for (const x of PHARMALINK_EXTRA_ATTRS) {
    let have;
    try {
      have = new Set((await db.listAttributes(DB, x.collection, [Query.limit(100)])).attributes.map((a) => a.key));
    } catch {
      console.warn("skip (collection missing)", x.collection);
      continue;
    }
    for (const a of x.attrs) {
      if (have.has(a.key)) continue;
      await db.createStringAttribute(DB, x.collection, a.key, a.size, false, undefined, !!a.array);
      console.log("+attr", x.collection, a.key);
    }
  }
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
