#!/usr/bin/env node
/**
 * Rx pharmacy team recovery (DRY-RUN BY DEFAULT).
 *
 * Ensures each pharmacies document has a matching Appwrite Auth team
 * `pharmacy_<pharmacyId>`, and optionally copies memberships from legacy teams
 * via an owner-supplied map file.
 *
 * Usage:
 *   # From a saved inventory (no live API key needed for planning):
 *   node scripts/rx-team-recovery.mjs --inventory inv.json
 *   # Live read-only:
 *   APPWRITE_API_KEY=... node scripts/rx-team-recovery.mjs
 *   # Apply (creates missing teams / memberships only — never deletes):
 *   APPWRITE_API_KEY=... node scripts/rx-team-recovery.mjs --apply --confirm-project <id>
 *   # Legacy map JSON: { "team_org_soulpharma": "6aa69fd7002fba82c6dd", ... }
 *   ... --map legacy-map.json
 *
 * Required API key scopes for --apply: teams.read, teams.write.
 * Does NOT dump patient PHI. Pharmacies are public directory rows.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PHARMACY_TEAM_PREFIX = "pharmacy_";
export const REVIEWER_TEAM_ID = process.env.RX_REVIEWER_TEAM_ID || "verified_pharmacists";
export const RX_FUNCTIONS_NEEDING_TEAMS_READ = [
  "rx-order-service",
  "pharmacy-update-quote",
  "submit-annotation",
];

export function pharmacyTeamId(pharmacyId) {
  const id = String(pharmacyId || "").trim();
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/.test(id)) return null;
  const team = `${PHARMACY_TEAM_PREFIX}${id}`;
  return team.length <= 36 ? team : null;
}

/**
 * Pure planner.
 * inventory: { pharmacies:[{$id,name}], teams:[{$id,name,total?}], memberships?:{ [teamId]:[{userId,roles,userEmail?}] }, function_scopes_live?:{} }
 * legacyMap: { [legacyTeamId]: pharmacyId }
 */
export function buildTeamPlan(inventory, { legacyMap = {}, reviewerTeam = REVIEWER_TEAM_ID } = {}) {
  const teamsById = new Map((inventory.teams || []).map((t) => [t.$id, t]));
  const memberships = inventory.memberships || {};
  const plan = {
    reviewerTeam,
    pharmacies: [],
    teamsToCreate: [],
    membershipsToAdd: [],
    legacyUnmapped: [],
    legacyMapped: [],
    scopeGaps: [],
    totals: { pharmacies: 0, teamsMissing: 0, membershipsMissing: 0 },
  };

  for (const p of inventory.pharmacies || []) {
    const teamId = pharmacyTeamId(p.$id);
    const exists = teamId ? teamsById.has(teamId) : false;
    const entry = {
      pharmacyId: p.$id,
      name: p.name || p.$id,
      teamId,
      teamExists: exists,
      memberCount: exists ? (memberships[teamId]?.length ?? teamsById.get(teamId)?.total ?? 0) : 0,
    };
    plan.pharmacies.push(entry);
    plan.totals.pharmacies += 1;
    if (!teamId) continue;
    if (!exists) {
      plan.totals.teamsMissing += 1;
      plan.teamsToCreate.push({ teamId, name: entry.name, pharmacyId: p.$id });
    }
  }

  if (!teamsById.has(reviewerTeam)) {
    plan.teamsToCreate.push({ teamId: reviewerTeam, name: "Verified Pharmacists", pharmacyId: null });
    plan.totals.teamsMissing += 1;
  }

  for (const [legacyId, pharmacyId] of Object.entries(legacyMap || {})) {
    const target = pharmacyTeamId(pharmacyId);
    if (!target) {
      plan.legacyUnmapped.push({ legacyId, reason: "invalid_pharmacy_id", pharmacyId });
      continue;
    }
    const legacyMembers = memberships[legacyId] || [];
    const targetMembers = new Set((memberships[target] || []).map((m) => m.userId));
    const toAdd = [];
    for (const m of legacyMembers) {
      if (!m.userId) continue;
      if (targetMembers.has(m.userId)) continue;
      toAdd.push({
        teamId: target,
        userId: m.userId,
        userEmail: m.userEmail || undefined,
        roles: Array.isArray(m.roles) && m.roles.length ? m.roles : ["pharmacist"],
        fromLegacy: legacyId,
      });
    }
    plan.legacyMapped.push({ legacyId, pharmacyId, targetTeamId: target, copyCount: toAdd.length });
    plan.membershipsToAdd.push(...toAdd);
  }

  // Legacy teams that look pharmacy-related but are not in the map
  for (const t of inventory.teams || []) {
    const id = t.$id;
    if (id.startsWith(PHARMACY_TEAM_PREFIX) || id === reviewerTeam) continue;
    if (/pharm|med.?care|soul/i.test(id + " " + (t.name || ""))) {
      if (!(legacyMap && legacyMap[id])) {
        plan.legacyUnmapped.push({ legacyId: id, name: t.name, reason: "no_map_entry" });
      }
    }
  }

  plan.totals.membershipsMissing = plan.membershipsToAdd.length;

  const liveScopes = inventory.function_scopes_live || {};
  for (const fn of RX_FUNCTIONS_NEEDING_TEAMS_READ) {
    const scopes = liveScopes[fn];
    if (scopes == null) continue; // unknown
    if (!scopes.includes("teams.read")) {
      plan.scopeGaps.push({
        functionId: fn,
        liveScopes: scopes,
        required: "teams.read",
        note: scopes.length === 0
          ? "empty function scopes — if APPWRITE_API_KEY secret is used, that key must include teams.read"
          : "add teams.read to function scopes or API key",
      });
    }
  }

  return plan;
}

export function formatTeamPlan(plan, { mode }) {
  const lines = [];
  lines.push(`rx-team-recovery — ${mode}`);
  lines.push(`reviewer team: ${plan.reviewerTeam}`);
  lines.push("");
  lines.push("pharmacy_id                         name                          team_id                                  exists  members");
  for (const p of plan.pharmacies) {
    lines.push(
      `${String(p.pharmacyId).padEnd(34)} ${String(p.name).slice(0, 28).padEnd(28)} ${String(p.teamId || "-").padEnd(40)} ${String(p.teamExists).padEnd(6)} ${p.memberCount}`,
    );
  }
  lines.push("");
  lines.push(`Teams to create (${plan.teamsToCreate.length}):`);
  for (const t of plan.teamsToCreate) lines.push(`  ${t.teamId}  (${t.name})`);
  if (!plan.teamsToCreate.length) lines.push("  (none)");
  lines.push("");
  lines.push(`Memberships to add from legacy map (${plan.membershipsToAdd.length}):`);
  for (const m of plan.membershipsToAdd) {
    lines.push(`  ${m.teamId} <- ${m.userId} roles=${m.roles.join(",")} from ${m.fromLegacy}`);
  }
  if (!plan.membershipsToAdd.length) lines.push("  (none)");
  lines.push("");
  lines.push("Legacy teams not mapped (left untouched):");
  for (const u of plan.legacyUnmapped) lines.push(`  ${u.legacyId}${u.name ? ` (${u.name})` : ""} — ${u.reason}`);
  if (!plan.legacyUnmapped.length) lines.push("  (none)");
  lines.push("");
  lines.push("Function scope gaps (teams.read):");
  for (const g of plan.scopeGaps) lines.push(`  ${g.functionId}: live=${JSON.stringify(g.liveScopes)} — ${g.note}`);
  if (!plan.scopeGaps.length) lines.push("  (none detected in inventory)");
  lines.push("");
  lines.push(
    `totals: pharmacies=${plan.totals.pharmacies} teamsMissing=${plan.totals.teamsMissing} membershipsMissing=${plan.totals.membershipsMissing}`,
  );
  return lines.join("\n");
}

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

async function readLiveInventory(call, db) {
  const pharmacies = [];
  let cursor = null;
  for (;;) {
    const queries = [JSON.stringify({ method: "limit", values: [100] })];
    if (cursor) queries.push(JSON.stringify({ method: "cursorAfter", values: [cursor] }));
    const qs = queries.map((q) => `queries[]=${encodeURIComponent(q)}`).join("&");
    const page = await call(`/databases/${encodeURIComponent(db)}/collections/pharmacies/documents?${qs}`);
    const docs = page.documents || [];
    for (const d of docs) pharmacies.push({ $id: d.$id, name: d.name || d.data?.name || d.$id });
    if (docs.length < 100) break;
    cursor = docs[docs.length - 1].$id;
  }
  const teamsRes = await call(`/teams?queries[]=${encodeURIComponent(JSON.stringify({ method: "limit", values: [100] }))}`);
  const teams = teamsRes.teams || [];
  const memberships = {};
  for (const t of teams) {
    const m = await call(`/teams/${encodeURIComponent(t.$id)}/memberships?queries[]=${encodeURIComponent(JSON.stringify({ method: "limit", values: [100] }))}`);
    memberships[t.$id] = (m.memberships || []).map((x) => ({
      userId: x.userId,
      userEmail: x.userEmail,
      roles: x.roles || [],
    }));
  }
  return { pharmacies, teams, memberships };
}

async function applyTeamPlan(call, plan, log) {
  let created = 0;
  let memberships = 0;
  for (const t of plan.teamsToCreate) {
    await call("/teams", "POST", { teamId: t.teamId, name: t.name, roles: ["owner", "pharmacist"] });
    created += 1;
    log(`created team ${t.teamId}`);
  }
  for (const m of plan.membershipsToAdd) {
    const body = {
      roles: m.roles,
      ...(m.userEmail ? { email: m.userEmail } : {}),
      userId: m.userId,
    };
    await call(`/teams/${encodeURIComponent(m.teamId)}/memberships`, "POST", body);
    memberships += 1;
    log(`added ${m.userId} -> ${m.teamId}`);
  }
  return { teamsCreated: created, membershipsAdded: memberships };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const asJson = process.argv.includes("--json");
  const inventoryFile = arg("--inventory");
  const mapFile = arg("--map");
  const reportFile = arg("--report");
  const endpoint = process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1";
  const project = process.env.APPWRITE_PROJECT_ID || "6a54ac3a00272c02d6e0";
  const db = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
  const key = process.env.APPWRITE_API_KEY || "";

  if (apply && inventoryFile) throw new Error("--apply cannot be combined with --inventory (apply needs live API)");
  if (apply && arg("--confirm-project") !== project) {
    throw new Error(`--apply requires --confirm-project ${project}`);
  }

  const legacyMap = mapFile ? JSON.parse(fs.readFileSync(mapFile, "utf8")) : {};
  let inventory;
  let call = null;
  if (inventoryFile) {
    inventory = JSON.parse(fs.readFileSync(inventoryFile, "utf8"));
  } else {
    if (!key) throw new Error("APPWRITE_API_KEY is required (or pass --inventory <file>)");
    call = api(endpoint, project, key);
    inventory = await readLiveInventory(call, db);
  }

  const plan = buildTeamPlan(inventory, { legacyMap });
  const mode = apply ? "APPLY" : `DRY RUN${inventoryFile ? ` (inventory ${path.basename(inventoryFile)})` : " (live, read-only)"}`;
  const report = { mode, project, database: db, generatedAt: new Date().toISOString(), plan };
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else console.log(formatTeamPlan(plan, { mode }));

  if (apply) {
    report.result = await applyTeamPlan(call, plan, (m) => console.error(m));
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
