#!/usr/bin/env node
/**
 * Prescription / order data isolation migration (DRY-RUN BY DEFAULT).
 *
 * 1. Sets explicit per-document permissions on every existing document in
 *    prescriptions, prescription_items, orders, order_quotes, order_messages,
 *    user_profiles and annotations, derived from owner fields
 *    (policy: functions/ocr-prescription-parser/src/rx-access.js).
 * 2. Then changes those collections to documentSecurity=true with collection-level
 *    permissions ONLY create("users") (no collection-wide read/update/delete).
 *
 * Documents are updated BEFORE the collection change so owners never lose access.
 * Documents with no resolvable owner (e.g. empty user_id) get no user permission
 * and become server/admin-only; they are listed in the report.
 *
 * Usage:
 *   APPWRITE_API_KEY=... node scripts/rx-data-isolation-migration.mjs            # dry run (live read-only)
 *   node scripts/rx-data-isolation-migration.mjs --snapshot snap.json            # dry run from a snapshot
 *   APPWRITE_API_KEY=... node scripts/rx-data-isolation-migration.mjs --apply --confirm-project <projectId>
 *   add --json for machine-readable output, --report <file> to save it.
 *
 * Required API key scopes: collections.read, documents.read (+ collections.write,
 * documents.write for --apply).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  RX_COLLECTIONS,
  TARGET_COLLECTION_PERMISSIONS,
  REVIEWER_TEAM_ID,
  expectedPermissions,
} from "../functions/ocr-prescription-parser/src/rx-access.js";

const sameSet = (a = [], b = []) => {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/**
 * Pure planner. snapshot: { collections: { [id]: { permissions, documentSecurity, documents[] } } }
 */
export function buildPlan(snapshot, { reviewerTeam = REVIEWER_TEAM_ID } = {}) {
  const cols = snapshot.collections || {};
  const docsOf = (c) => (cols[c]?.documents || []);
  const prescriptionsById = new Map(docsOf("prescriptions").map((d) => [d.$id, d]));
  const ordersById = new Map(docsOf("orders").map((d) => [d.$id, d]));
  const ctx = { prescriptionsById, ordersById, reviewerTeam };

  const plan = {
    reviewerTeam,
    collections: {},
    documentUpdates: [],
    collectionUpdates: [],
    teamsReferenced: new Set(),
    totals: { documents: 0, lackingPerDocUserPermission: 0, toUpdate: 0, alreadyCorrect: 0, noOwner: 0 },
  };

  for (const c of RX_COLLECTIONS) {
    const meta = cols[c];
    const entry = {
      exists: Boolean(meta),
      currentPermissions: meta?.permissions || [],
      currentDocumentSecurity: meta?.documentSecurity ?? null,
      targetPermissions: [...TARGET_COLLECTION_PERMISSIONS],
      documents: 0,
      lackingPerDocUserPermission: 0,
      toUpdate: 0,
      alreadyCorrect: 0,
      noOwner: [],
      issues: {},
    };
    plan.collections[c] = entry;
    if (!meta) continue;
    for (const doc of meta.documents || []) {
      entry.documents += 1;
      const current = Array.isArray(doc.$permissions) ? doc.$permissions : [];
      if (!current.some((p) => /"user:/.test(p))) entry.lackingPerDocUserPermission += 1;
      const exp = expectedPermissions(c, doc, ctx);
      for (const issue of exp.issues) entry.issues[issue] = (entry.issues[issue] || 0) + 1;
      if (!exp.owner) entry.noOwner.push(doc.$id);
      for (const p of exp.permissions) {
        const m = p.match(/"team:([^"]+)"/);
        if (m) plan.teamsReferenced.add(m[1]);
      }
      if (sameSet(current, exp.permissions)) {
        entry.alreadyCorrect += 1;
      } else {
        entry.toUpdate += 1;
        plan.documentUpdates.push({ collection: c, id: doc.$id, from: current, to: exp.permissions, owner: exp.owner });
      }
    }
    const needsCollectionChange =
      !sameSet(entry.currentPermissions, entry.targetPermissions) || entry.currentDocumentSecurity !== true;
    if (needsCollectionChange) {
      plan.collectionUpdates.push({
        collection: c,
        from: { permissions: entry.currentPermissions, documentSecurity: entry.currentDocumentSecurity },
        to: { permissions: entry.targetPermissions, documentSecurity: true },
      });
    }
    plan.totals.documents += entry.documents;
    plan.totals.lackingPerDocUserPermission += entry.lackingPerDocUserPermission;
    plan.totals.toUpdate += entry.toUpdate;
    plan.totals.alreadyCorrect += entry.alreadyCorrect;
    plan.totals.noOwner += entry.noOwner.length;
  }
  plan.teamsReferenced = [...plan.teamsReferenced].sort();
  return plan;
}

export function formatPlan(plan, { mode }) {
  const lines = [];
  lines.push(`rx-data-isolation migration — ${mode}`);
  lines.push(`reviewer team: ${plan.reviewerTeam}`);
  lines.push("");
  lines.push("collection           docs  noUserPerm  toUpdate  ok  noOwner  issues");
  for (const [c, e] of Object.entries(plan.collections)) {
    if (!e.exists) {
      lines.push(`${c.padEnd(20)} (collection missing — skipped)`);
      continue;
    }
    const issues = Object.entries(e.issues).map(([k, v]) => `${k}=${v}`).join(",") || "-";
    lines.push(
      `${c.padEnd(20)} ${String(e.documents).padStart(4)}  ${String(e.lackingPerDocUserPermission).padStart(10)}  ${String(e.toUpdate).padStart(8)}  ${String(e.alreadyCorrect).padStart(2)}  ${String(e.noOwner.length).padStart(7)}  ${issues}`,
    );
  }
  const t = plan.totals;
  lines.push(
    `TOTAL                ${String(t.documents).padStart(4)}  ${String(t.lackingPerDocUserPermission).padStart(10)}  ${String(t.toUpdate).padStart(8)}  ${String(t.alreadyCorrect).padStart(2)}  ${String(t.noOwner).padStart(7)}`,
  );
  lines.push("");
  lines.push("Collection permission changes (applied AFTER document updates):");
  for (const u of plan.collectionUpdates) {
    lines.push(`  ${u.collection}: ${JSON.stringify(u.from.permissions)} docSec=${u.from.documentSecurity} -> ${JSON.stringify(u.to.permissions)} docSec=true`);
  }
  if (!plan.collectionUpdates.length) lines.push("  (none)");
  lines.push("");
  lines.push("Documents with no resolvable owner (become server/admin-only):");
  for (const [c, e] of Object.entries(plan.collections)) if (e.noOwner?.length) lines.push(`  ${c}: ${e.noOwner.join(", ")}`);
  lines.push("");
  lines.push(`Teams referenced by new permissions (must exist for access to work): ${plan.teamsReferenced.join(", ") || "-"}`);
  lines.push("");
  lines.push("Document permission changes:");
  for (const u of plan.documentUpdates) lines.push(`  ${u.collection}/${u.id}: ${JSON.stringify(u.from)} -> ${JSON.stringify(u.to)}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Live I/O
// ---------------------------------------------------------------------------
function api(endpoint, project, key) {
  const base = endpoint.replace(/\/$/, "");
  return async (p, method = "GET", data) => {
    const res = await fetch(base + p, {
      method,
      headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key, "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 200)}`), { status: res.status });
    return text ? JSON.parse(text) : {};
  };
}

async function readLiveSnapshot(call, db) {
  const out = { collections: {} };
  for (const c of RX_COLLECTIONS) {
    let meta;
    try {
      meta = await call(`/databases/${encodeURIComponent(db)}/collections/${encodeURIComponent(c)}`);
    } catch (e) {
      if (e.status === 404) continue;
      throw e;
    }
    const documents = [];
    let cursor = null;
    for (;;) {
      const queries = [JSON.stringify({ method: "limit", values: [100] })];
      if (cursor) queries.push(JSON.stringify({ method: "cursorAfter", values: [cursor] }));
      const qs = queries.map((q) => `queries[]=${encodeURIComponent(q)}`).join("&");
      const page = await call(`/databases/${encodeURIComponent(db)}/collections/${encodeURIComponent(c)}/documents?${qs}`);
      const docs = page.documents || [];
      documents.push(...docs);
      if (docs.length < 100) break;
      cursor = docs[docs.length - 1].$id;
    }
    out.collections[c] = { permissions: meta.$permissions || [], documentSecurity: meta.documentSecurity, name: meta.name, enabled: meta.enabled, documents };
  }
  return out;
}

async function applyPlan(call, db, plan, snapshot, log) {
  let docs = 0;
  for (const u of plan.documentUpdates) {
    await call(`/databases/${encodeURIComponent(db)}/collections/${encodeURIComponent(u.collection)}/documents/${encodeURIComponent(u.id)}`, "PATCH", { data: {}, permissions: u.to });
    docs += 1;
  }
  log(`updated ${docs} document permission sets`);
  for (const u of plan.collectionUpdates) {
    const meta = snapshot.collections[u.collection];
    await call(`/databases/${encodeURIComponent(db)}/collections/${encodeURIComponent(u.collection)}`, "PUT", {
      name: meta.name || u.collection,
      permissions: u.to.permissions,
      documentSecurity: true,
      enabled: meta.enabled !== false,
    });
    log(`collection ${u.collection} -> ${JSON.stringify(u.to.permissions)} documentSecurity=true`);
  }
  return { documentsUpdated: docs, collectionsUpdated: plan.collectionUpdates.length };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const asJson = process.argv.includes("--json");
  const snapshotFile = arg("--snapshot");
  const reportFile = arg("--report");
  const endpoint = process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1";
  const project = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
  const db = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
  const key = process.env.APPWRITE_API_KEY || "";

  if (apply && snapshotFile) throw new Error("--apply cannot be combined with --snapshot");
  if (apply && arg("--confirm-project") !== project) {
    throw new Error(`--apply requires --confirm-project ${project}`);
  }
  let snapshot;
  let call = null;
  if (snapshotFile) {
    snapshot = JSON.parse(fs.readFileSync(snapshotFile, "utf8"));
  } else {
    if (!key) throw new Error("APPWRITE_API_KEY is required (or pass --snapshot <file>)");
    call = api(endpoint, project, key);
    snapshot = await readLiveSnapshot(call, db);
  }
  const plan = buildPlan(snapshot);
  const mode = apply ? "APPLY" : `DRY RUN${snapshotFile ? ` (snapshot ${path.basename(snapshotFile)})` : " (live, read-only)"}`;
  const report = { mode, project, database: db, generatedAt: new Date().toISOString(), plan };
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else console.log(formatPlan(plan, { mode }));
  if (apply) {
    report.result = await applyPlan(call, db, plan, snapshot, (m) => console.error(m));
    console.error(`applied: ${JSON.stringify(report.result)}`);
  } else {
    console.error("\nDry run only. Nothing was changed.");
  }
  if (reportFile) fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}

