#!/usr/bin/env node
/**
 * Mood indicator — Appwrite table schema as code. PROPOSAL: NOT RUN.
 * Creating these needs the owner's explicit approval (docs/proposals/mood-indicator-appwrite.md).
 *
 *   node scripts/provision-mood-indicator-tables.mjs     # prints the plan only (default)
 *   APPWRITE_API_KEY=... node scripts/provision-mood-indicator-tables.mjs --apply --owner-approved
 *
 * Access model (all five tables: no table-level permissions, row security on):
 *   - No client create/update/delete anywhere. mood_reports, mood_reporter_credibility, mood_scores and
 *     mood_score_audit are written ONLY by the mood-indicator-service function (API key).
 *   - mood_research_claims: reviewers add rows; only reviewed rows get read("any"), staged rows get none.
 *   - mood_reports: read for the Management team + label:admin only. Reporters use the function's
 *     my_reports action (safe fields only).
 *   - mood_scores: read("any") on AGGREGATES only (no community number or weight under 10 reports).
 *   - mood_score_audit: Management team + label:admin. mood_reporter_credibility: same, plus the owner.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const APPLY = process.argv.includes("--apply") && process.argv.includes("--owner-approved");
const REVIEWER_TEAM = "6a69695400002dade84d";

const s = (key, size, required = false, extra = {}) => ({ key, type: "string", size, required, ...extra });
const i = (key, required = false, min, max) => ({ key, type: "integer", required, min, max });
const d = (key, required = false) => ({ key, type: "double", required });
const b = (key, required = false) => ({ key, type: "boolean", required });
const dt = (key, required = false) => ({ key, type: "datetime", required });
const SUBJECT = [s("subject_type", 20, true), s("subject_key", 64, true)];

export const MOOD_TABLES = [
  {
    // Row security: only rows a reviewer has checked get read("any"); staged rows stay invisible.
    id: "mood_research_claims", name: "Mood research claims (reviewed)", read: [], rowSecurity: true,
    attrs: [...SUBJECT, s("mood", 24, true), s("source_type", 24, true), s("citation_url", 500, true), s("title", 300, true), s("pmid", 12), s("quote", 1000),
      s("frequency_band", 16), s("study_design", 24), i("sample_size", false, 0), i("year", false, 1900, 2100), d("effect_score"), s("reviewed_by", 36), dt("reviewed_at"),
      s("interaction_with", 64), s("notes", 500)],
    indexes: [["subject", ["subject_type", "subject_key"]], ["interaction_with", ["interaction_with"]], ["subject_reviewed", ["subject_type", "subject_key", "reviewed_by"]]],
  },
  {
    id: "mood_reports", name: "Mood reports (private, moderated)", read: [], rowSecurity: true,
    attrs: [s("reporter_id", 36, true), ...SUBJECT, s("product_ref", 64), s("dose", 80, true), i("duration_days", true, 1, 3650), s("age_band", 12, true), s("sex", 20, true),
      i("score_anxiety", true, 0, 5), i("score_low_mood", true, 0, 5), i("score_irritability", true, 0, 5), i("score_sleep_disruption", true, 0, 5), i("score_euphoria", true, 0, 5),
      i("onset_days", false, 0, 3650), b("stopped_early"), s("free_text", 1000), b("attested", true), s("status", 12, true), s("flags", 24, false, { array: true }),
      i("priority_rank", true, 1, 3), i("reporter_credibility", false, 0, 100), s("reviewer_id", 36), dt("reviewed_at"), s("review_note", 500)],
    indexes: [["reporter_subject_created", ["reporter_id", "subject_type", "subject_key", "$createdAt"]], ["reporter_created", ["reporter_id", "$createdAt"]], ["status_priority", ["status", "priority_rank"]], ["subject_status", ["subject_type", "subject_key", "status"]], ["reporter", ["reporter_id"]]],
  },
  {
    id: "mood_reporter_credibility", name: "Mood reporter credibility", read: [], rowSecurity: true,
    attrs: [s("user_id", 36, true), i("credibility", true, 0, 100), b("banned"), i("approved_count", false, 0), i("rejected_count", false, 0), i("spam_count", false, 0)],
    indexes: [["banned", ["banned"]]],
  },
  {
    id: "mood_scores", name: "Mood scores (public aggregates)", read: [], rowSecurity: true,
    attrs: [...SUBJECT, s("mood", 24, true), d("research_score"), s("research_confidence", 12, true), i("studies_count", false, 0), i("labels_count", false, 0), d("community_score"),
      i("community_reports", false, 0), i("hidden_outliers", false, 0), i("confidence", true, 0, 100), d("final_score"), s("badge", 10, true), b("divergence_alert")],
    indexes: [["subject", ["subject_type", "subject_key"]], ["divergence", ["divergence_alert"]]],
  },
  {
    id: "mood_score_audit", name: "Mood score audit log", read: [], rowSecurity: true,
    attrs: [...SUBJECT, s("mood", 24, true), s("reason", 24, true), d("prev_final"), d("next_final"), i("prev_confidence", false, 0, 100), i("next_confidence", false, 0, 100),
      s("prev_badge", 10), s("next_badge", 10), s("actor_id", 36), s("detail", 500)],
    indexes: [["subject", ["subject_type", "subject_key"]]],
  },
];

export const MOOD_FUNCTION = {
  $id: "mood-indicator-service", name: "Mood indicator service", // node-18.0 = the live runtime the other functions run on; the code also runs on node-22.
  runtime: "node-18.0", execute: ["users"],
  scopes: ["documents.read", "documents.write", "teams.read"], timeout: 15, enabled: true, logging: true,
  entrypoint: "src/main.js", commands: "npm install", path: "functions/mood-indicator-service",
  env: { MOOD_REVIEWER_TEAM_ID: REVIEWER_TEAM },
};

async function main() {
  if (!APPLY) {
    console.log(JSON.stringify({ database: DB, dryRun: true, tables: MOOD_TABLES, function: MOOD_FUNCTION }, null, 2));
    return;
  }
  const KEY = process.env.APPWRITE_API_KEY;
  if (!KEY) throw new Error("APPWRITE_API_KEY required for --apply");
  const { Client, Databases, Permission, Role, Query } = await import("node-appwrite");
  const db = new Databases(new Client().setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1").setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0").setKey(KEY));
  for (const c of MOOD_TABLES) {
    const perms = c.read.includes("any") ? [Permission.read(Role.any())] : [];
    let exists = true;
    try {
      await db.getCollection(DB, c.id);
    } catch (e) {
      if (e?.code !== 404) throw e;
      exists = false;
    }
    if (exists) await db.updateCollection(DB, c.id, c.name, perms, c.rowSecurity, true);
    else await db.createCollection(DB, c.id, c.name, perms, c.rowSecurity, true);
    const have = new Set((await db.listAttributes(DB, c.id, [Query.limit(100)])).attributes.map((a) => a.key));
    for (const a of c.attrs) {
      if (have.has(a.key)) continue;
      if (a.type === "string") await db.createStringAttribute(DB, c.id, a.key, a.size, !!a.required, undefined, !!a.array);
      else if (a.type === "integer") await db.createIntegerAttribute(DB, c.id, a.key, !!a.required, a.min, a.max);
      else if (a.type === "double") await db.createFloatAttribute(DB, c.id, a.key, !!a.required);
      else if (a.type === "datetime") await db.createDatetimeAttribute(DB, c.id, a.key, !!a.required);
      else if (a.type === "boolean") await db.createBooleanAttribute(DB, c.id, a.key, !!a.required);
    }
    // Attributes are created asynchronously: wait until all are available before indexing.
    for (let tries = 0; ; tries++) {
      const list = (await db.listAttributes(DB, c.id, [Query.limit(100)])).attributes;
      const failed = list.filter((a) => a.status === "failed");
      if (failed.length) throw new Error(`${c.id}: attribute(s) failed: ${failed.map((a) => a.key).join(", ")}`);
      if (c.attrs.every((a) => list.some((x) => x.key === a.key && x.status === "available"))) break;
      if (tries > 60) throw new Error(`${c.id}: attributes not available after 2 minutes`);
      await new Promise((r) => setTimeout(r, 2000));
    }
    for (const [key, attrs] of c.indexes) {
      try {
        await db.createIndex(DB, c.id, key, "key", attrs);
      } catch (e) {
        if (!(e?.code === 409 || /already exists/i.test(e?.message || ""))) throw e;
      }
    }
    console.log("ok", c.id);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
