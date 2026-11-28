#!/usr/bin/env node
/**
 * Interactions checker — PROPOSED Appwrite tables (schema as code). PLAN ONLY.
 * This script has no --apply mode: creating these needs explicit owner approval, and would be
 * added in a follow-up once approved. See docs/interactions/appwrite-proposal.md.
 *
 *   node scripts/provision-interactions-collections.mjs     # prints the plan
 *
 * Recommended (cheaper) path needs NO tables: reviewed records ship as a static JSON file
 * (0 Appwrite reads). These tables are only for an in-app pharmacist review queue + audit log.
 */
const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const s = (key, size = 255, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });

export const INTERACTIONS_COLLECTIONS = [
  {
    id: "interaction_records",
    name: "Interaction records (review queue)",
    rowSecurity: false,
    // No client create/update/delete. Reads limited to reviewers; writes via API key (script) only.
    permissions: ['read("label:reviewer")', 'read("label:admin")'],
    attrs: [
      s("record_id", 200, true), s("kind", 20, true),
      s("a_type", 24, true), s("a_key", 64, true), s("b_type", 24, true), s("b_key", 64, true),
      s("severity", 20, true), s("severity_basis", 200, true),
      s("mechanism", 1000), s("clinical_effect", 1000), s("management", 1000),
      s("source_excerpt", 2000, true), s("citations_json", 4000, true),
      s("match_type", 10, true), s("flags", 64, false, { array: true }),
      s("review_status", 20, true), s("reviewed_by", 64), { key: "last_reviewed", type: "datetime", required: false },
      s("dataset_version", 64, true),
    ],
    indexes: [["record_id", ["record_id"], "unique"], ["review_status_severity", ["review_status", "severity"]], ["a_key", ["a_key"]], ["b_key", ["b_key"]]],
  },
  {
    id: "interaction_review_log",
    name: "Interaction review audit log",
    rowSecurity: false,
    permissions: ['read("label:admin")'],
    attrs: [
      s("record_id", 200, true), s("action", 20, true), s("actor_id", 36, true),
      s("before_json", 4000), s("after_json", 4000), s("note", 500), { key: "at", type: "datetime", required: true },
    ],
    indexes: [["record_id_at", ["record_id", "at"]]],
  },
];

if (process.argv.includes("--apply")) {
  console.error("Refusing: no apply mode. These tables need owner approval first (docs/interactions/appwrite-proposal.md).");
  process.exit(1);
}
console.log(JSON.stringify({ database: DB, plan: INTERACTIONS_COLLECTIONS }, null, 2));
