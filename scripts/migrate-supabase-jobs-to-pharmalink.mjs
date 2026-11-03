#!/usr/bin/env node
/**
 * Pharmalink P4: migrate Supabase /jobs (public.professional_job_posts) to Appwrite pl_jobs.
 * DRY RUN BY DEFAULT: reads only and prints counts + conflict reasons (no job text, no ids, no secrets).
 * --apply additionally requires PHARMALINK_P4_ENABLED=true and APPWRITE_API_KEY; it creates missing
 * documents only (deterministic id "sj"+sha256(supabase id)), never updates or deletes.
 *
 * Env: SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_KEY (anon key: RLS returns published rows only),
 *      APPWRITE_API_KEY (optional in dry run: without it, company matching + duplicate checks are skipped).
 * Mapping: status published -> published; paused/closed/archived -> closed; draft -> skipped.
 *          company_name (case-insensitive) or company_slug -> active pl_companies by name; no match = conflict.
 */
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const EMPLOYMENT = ["full_time", "part_time", "contract", "internship", "temporary"];
const WORKPLACE = ["on_site", "hybrid", "remote"];
const STATUS = { published: "published", paused: "closed", closed: "closed", archived: "closed" };
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "");
export const targetId = (supabaseId) => `sj${createHash("sha256").update(String(supabaseId)).digest("hex").slice(0, 34)}`;

export function mapSupabaseJob(row, companies) {
  const id = targetId(row.id);
  if (row.status === "draft" || !STATUS[row.status]) return { id, skip: row.status === "draft" ? "draft" : "unknown_status" };
  const co = companies.find((c) => c.status === "active" && (norm(c.name) === norm(row.company_name) || norm(c.name) === norm(row.company_slug)));
  if (!co) return { id, conflict: "no_matching_company" };
  if (!EMPLOYMENT.includes(row.employment_type) || !WORKPLACE.includes(row.workplace_type)) return { id, conflict: "invalid_type" };
  if (String(row.description || "").length > 20000) return { id, conflict: "description_too_long" };
  if (row.status === "published" && row.closes_at && Date.parse(row.closes_at) <= Date.now()) return { id, conflict: "already_past_closes_at" };
  return {
    id,
    doc: {
      company_id: co.$id, company_name: String(co.name).slice(0, 160), posted_by: "import:supabase", title: String(row.title).slice(0, 200), description: String(row.description),
      requirements: String(row.requirements || "").slice(0, 5000), employment_type: row.employment_type, workplace_type: row.workplace_type,
      city: String(row.city || "").slice(0, 64), country: String(row.country || "").slice(0, 64), skills: (row.skills || []).slice(0, 20).map((s) => String(s).slice(0, 48)),
      status: STATUS[row.status], published_at: row.published_at || null, closes_at: row.closes_at || null,
    },
  };
}
/** Counts only. `report` never contains job text or ids. */
export function planMigration(rows, companies, existingIds = new Set()) {
  const counts = { source: rows.length, mappable: 0, already_imported: 0, skipped: {}, conflicts: {} };
  const docs = [];
  for (const r of rows) {
    const m = mapSupabaseJob(r, companies);
    if (existingIds.has(m.id)) counts.already_imported++;
    else if (m.skip) counts.skipped[m.skip] = (counts.skipped[m.skip] || 0) + 1;
    else if (m.conflict) counts.conflicts[m.conflict] = (counts.conflicts[m.conflict] || 0) + 1;
    else { counts.mappable++; docs.push(m); }
  }
  return { counts, report: { counts }, docs };
}

export const PAGE_SIZE = 1000;
export const normalizeBaseUrl = (url) => String(url || "").trim().replace(/\/+$/, "");
/** PostgREST pagination via limit/offset query params (stable order by created_at, id). */
export function pageUrl(url, offset, limit = PAGE_SIZE) {
  return `${normalizeBaseUrl(url)}/rest/v1/professional_job_posts?select=*&order=created_at.asc,id.asc&limit=${limit}&offset=${offset}`;
}
export async function fetchSupabaseJobs(url, key, fetchImpl = fetch) {
  const rows = [];
  for (let from = 0; from < 100_000; from += PAGE_SIZE) {
    const res = await fetchImpl(pageUrl(url, from), { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`Supabase read failed: HTTP ${res.status}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Set SUPABASE_URL and SUPABASE_KEY");
  if (apply && process.env.PHARMALINK_P4_ENABLED !== "true") throw new Error("--apply requires PHARMALINK_P4_ENABLED=true");
  const rows = await fetchSupabaseJobs(url, key);
  let companies = [];
  const existing = new Set();
  let db = null;
  if (process.env.APPWRITE_API_KEY) {
    const { Client, Databases, Query } = await import("node-appwrite");
    db = new Databases(new Client().setEndpoint(process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1").setProject(process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0").setKey(process.env.APPWRITE_API_KEY));
    companies = (await db.listDocuments(DB, "pl_companies", [Query.limit(500)])).documents;
    for (const r of rows) { const id = targetId(r.id); if (await db.getDocument(DB, "pl_jobs", id).catch(() => null)) existing.add(id); }
  } else if (apply) throw new Error("--apply requires APPWRITE_API_KEY");
  const plan = planMigration(rows, companies, existing);
  console.log(JSON.stringify({ dryRun: !apply, companyMatching: !!db, ...plan.report }, null, 2));
  if (!apply) return;
  for (const m of plan.docs) await db.createDocument(DB, "pl_jobs", m.id, m.doc, ['read("any")']);
  console.log(JSON.stringify({ created: plan.docs.length }));
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) main().catch((e) => { console.error(e.message); process.exit(1); });
