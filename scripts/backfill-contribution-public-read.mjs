#!/usr/bin/env node
/**
 * Add document-level read("any") to approved drug_contributions.
 * DRY-RUN BY DEFAULT. Does not change collection permissions or settings.
 *
 * Run this after processContribution (the build that sets permissions on
 * approval) is deployed, and before removing collection-level read("any"):
 *
 *   APPWRITE_API_KEY=... node scripts/backfill-contribution-public-read.mjs
 *   APPWRITE_API_KEY=... node scripts/backfill-contribution-public-read.mjs --apply
 *
 * Idempotent: an approved row that already has read("any") is skipped.
 * Pending and rejected rows are not given public read. If a historical
 * document still has read("any"), read("users"), or read("guests"), that
 * public grant is removed and the owner/reviewer grants stay. A second
 * --apply is a no-op once every row is already in that shape.
 *
 * Required API key scopes: documents.read, and documents.write for --apply.
 * Defaults match the medicinesupport.app project. Override with
 * APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_DATABASE_ID.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyPublicReadPlan,
  planContributionPublicRead,
} from "../functions/processContribution/src/contribution-permissions.js";

const COLLECTION_ID = "drug_contributions";
const DEFAULT_ENDPOINT = "https://appwrite.medicinesupport.app/v1";
const DEFAULT_PROJECT = "6a54ac3a00272c02d6e0";
const DEFAULT_DATABASE = "medicine_support_hub";
const PAGE_SIZE = 100;

export { applyPublicReadPlan, planContributionPublicRead };

export function writesEnabled(argv = process.argv) {
  return argv.includes("--apply");
}

function api(endpoint, project, key) {
  const base = endpoint.replace(/\/$/, "");
  return async (pathname, method = "GET", data) => {
    const res = await fetch(base + pathname, {
      method,
      headers: {
        "X-Appwrite-Project": project,
        "X-Appwrite-Key": key,
        "Content-Type": "application/json",
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`${method} ${pathname} -> ${res.status} ${text.slice(0, 200)}`);
    }
    return text ? JSON.parse(text) : {};
  };
}

export async function listContributionDocuments(call, databaseId) {
  const documents = [];
  let cursor = null;
  for (;;) {
    const queries = [JSON.stringify({ method: "limit", values: [PAGE_SIZE] })];
    if (cursor) queries.push(JSON.stringify({ method: "cursorAfter", values: [cursor] }));
    const qs = queries.map((query) => `queries[]=${encodeURIComponent(query)}`).join("&");
    const page = await call(
      `/databases/${encodeURIComponent(databaseId)}/collections/${encodeURIComponent(COLLECTION_ID)}/documents?${qs}`,
    );
    const docs = page.documents || [];
    documents.push(...docs);
    if (docs.length < PAGE_SIZE) break;
    cursor = docs[docs.length - 1].$id;
  }
  return documents;
}

export function formatPlan(plan, { apply }) {
  const pending = plan.skipped.filter((row) => row.reason === "not_approved").length;
  const already = plan.skipped.filter((row) => row.reason === "already_public").length;
  const adds = plan.toUpdate.filter((row) => row.action === "add_public_read").length;
  const removes = plan.toUpdate.filter((row) => row.action === "remove_public_read").length;
  const lines = [
    apply ? "APPLY document permissions on drug_contributions" : "DRY RUN (no writes)",
    `examined ${plan.examined}; add read("any") on ${adds} approved; remove public read on ${removes} pending/rejected; already public ${already}; left unchanged ${pending}`,
  ];
  for (const row of plan.toUpdate) {
    lines.push(`  ${row.id} status=${row.status || "?"} ${JSON.stringify(row.from)} -> ${JSON.stringify(row.to)}`);
  }
  lines.push("Does not change collection permissions.");
  if (!apply) {
    lines.push("Re-run with --apply to write. Remove collection read(\"any\") only after a later dry run shows 0 updates.");
  }
  return lines.join("\n");
}

async function patchDocument(call, databaseId, item) {
  await call(
    `/databases/${encodeURIComponent(databaseId)}/collections/${encodeURIComponent(COLLECTION_ID)}/documents/${encodeURIComponent(item.id)}`,
    "PATCH",
    { data: {}, permissions: item.to },
  );
}

export async function runBackfill({ documents, apply, write }) {
  const plan = planContributionPublicRead(documents);
  const result = await applyPublicReadPlan(plan, { apply, write });
  return { plan, ...result };
}

async function main() {
  const apply = writesEnabled(process.argv);
  const endpoint = process.env.APPWRITE_ENDPOINT || DEFAULT_ENDPOINT;
  const project = process.env.APPWRITE_PROJECT_ID || DEFAULT_PROJECT;
  const databaseId = process.env.APPWRITE_DATABASE_ID || DEFAULT_DATABASE;
  const key = process.env.APPWRITE_API_KEY || "";
  if (!key) {
    console.error("APPWRITE_API_KEY is required. Nothing was written.");
    process.exit(1);
  }
  const call = api(endpoint, project, key);
  const documents = await listContributionDocuments(call, databaseId);
  const { plan } = await runBackfill({
    documents,
    apply,
    write: (item) => patchDocument(call, databaseId, item),
  });
  console.log(formatPlan(plan, { apply }));
}

const isDirect =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  main().catch((error) => {
    console.error(error?.message || error);
    process.exit(1);
  });
}
