#!/usr/bin/env node
/**
 * Rx pharmacy team recovery (DRY-RUN BY DEFAULT).
 *
 * Plans matching Appwrite Auth teams `pharmacy_<pharmacyId>` and copies
 * confirmed memberships from legacy teams via an owner-supplied map file.
 * Missing pharmacy teams are created only when eligible members can be copied.
 * Apply stops on failure and reports completed writes; it is not transactional.
 * Failed or ambiguous writes require operator review before retrying.
 *
 * Usage:
 *   # From a saved inventory (no live API key needed for planning):
 *   node scripts/rx-team-recovery.mjs --inventory inv.json
 *   # Live read-only:
 *   APPWRITE_API_KEY=... node scripts/rx-team-recovery.mjs
 *   # Apply (creates teams / memberships; cleans up newly created empty teams):
 *   APPWRITE_API_KEY=... node scripts/rx-team-recovery.mjs --apply --confirm-project <id>
 *   # Legacy map JSON: { "team_org_soulpharma": "6aa69fd7002fba82c6dd", ... }
 *   ... --map legacy-map.json
 *
 * Required API key scopes for --apply: documents.read, teams.read, teams.write.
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
 * inventory: { pharmacies:[{$id,name}], teams:[{$id,name,total?}], memberships?:{ [teamId]:[{userId,roles,confirm}] }, function_scopes_live?:{} }
 * legacyMap: { [legacyTeamId]: pharmacyId }
 */
export function buildTeamPlan(inventory, { legacyMap = {}, reviewerTeam = REVIEWER_TEAM_ID } = {}) {
  const teamsById = new Map((inventory.teams || []).map((t) => [t.$id, t]));
  const memberships = inventory.memberships || {};
  const pharmacyIds = new Set((inventory.pharmacies || []).map((p) => p.$id));
  const scheduled = new Set();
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
    if (!pharmacyIds.has(pharmacyId)) {
      plan.legacyUnmapped.push({ legacyId, reason: "pharmacy_not_found", pharmacyId });
      continue;
    }
    const legacyMembers = memberships[legacyId] || [];
    const targetMembers = new Set((memberships[target] || []).map((m) => m.userId));
    const toAdd = [];
    for (const m of legacyMembers) {
      if (!m.userId || m.confirm !== true) continue;
      const identity = JSON.stringify([target, m.userId]);
      if (targetMembers.has(m.userId) || scheduled.has(identity)) continue;
      scheduled.add(identity);
      toAdd.push({
        teamId: target,
        userId: m.userId,
        roles: safeRoles(m.roles),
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

  plan.teamsToCreate = plan.teamsToCreate.filter((t) =>
    t.pharmacyId === null || plan.membershipsToAdd.some((m) => m.teamId === t.teamId));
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
    if (!res.ok) throw Object.assign(new Error(`${method} request failed (${res.status})`), { status: res.status });
    return text ? JSON.parse(text) : {};
  };
}

function safeRoles(roles) {
  const filtered = [...new Set((Array.isArray(roles) ? roles : [])
    .filter((role) => typeof role === "string" && role.toLowerCase() !== "owner"))];
  return filtered.length ? filtered : ["pharmacist"];
}

async function listAll(call, resource, field) {
  const entries = [];
  const cursors = new Set();
  let cursor;
  for (;;) {
    const queries = [{ method: "limit", values: [100] }];
    if (cursor) queries.push({ method: "cursorAfter", values: [cursor] });
    const qs = queries.map((q) => `queries[]=${encodeURIComponent(JSON.stringify(q))}`).join("&");
    const page = await call(`${resource}?${qs}`);
    if (!Array.isArray(page[field])) throw new Error(`Invalid ${field} page`);
    entries.push(...page[field]);
    if (page[field].length < 100) return entries;
    cursor = page[field].at(-1).$id;
    if (!cursor || cursors.has(cursor)) throw new Error(`Invalid ${field} cursor`);
    cursors.add(cursor);
  }
}

export async function readLiveInventory(call, db) {
  const pharmacies = await listAll(call, `/databases/${encodeURIComponent(db)}/collections/pharmacies/documents`, "documents");
  const teams = await listAll(call, "/teams", "teams");
  const memberships = {};
  for (const t of teams) {
    memberships[t.$id] = await listAll(call, `/teams/${encodeURIComponent(t.$id)}/memberships`, "memberships");
  }
  return { pharmacies, teams, memberships };
}

// Stop on the first failure. Preserve successful memberships and report every write.
export async function applyTeamPlan(call, plan, log = () => {}, db = "medicine_support_hub") {
  const result = { status: "complete", teamsCreated: [], membershipsAdded: [], teamsRemoved: [], failures: [] };
  let operation;
  let emptyTeam;
  try {
    const targets = new Set(plan.membershipsToAdd.map((m) => m.teamId));
    for (const teamId of targets) {
      const pharmacyId = teamId.slice(PHARMACY_TEAM_PREFIX.length);
      operation = { action: "verify_pharmacy", teamId };
      if (pharmacyTeamId(pharmacyId) !== teamId) throw new Error("Invalid pharmacy team");
      const pharmacy = await call(`/databases/${encodeURIComponent(db)}/collections/pharmacies/documents/${encodeURIComponent(pharmacyId)}`);
      if (pharmacy.$id !== pharmacyId) throw new Error("Pharmacy mismatch");
    }
    const creations = new Map(plan.teamsToCreate.map((t) => [t.teamId, t]));
    const seen = new Set();
    for (const teamId of new Set([...targets, ...creations.keys()])) {
      const t = creations.get(teamId);
      if (t && (targets.has(teamId) || t.pharmacyId === null)) {
        operation = { action: "create_team", teamId };
        await call("/teams", "POST", { teamId, name: t.name, roles: ["pharmacist"] });
        result.teamsCreated.push(teamId);
        if (t.pharmacyId !== null) emptyTeam = teamId;
      }
      for (const m of plan.membershipsToAdd.filter((m) => m.teamId === teamId)) {
        const identity = JSON.stringify([teamId, m.userId]);
        if (seen.has(identity)) continue;
        seen.add(identity);
        operation = { action: "add_membership", teamId, userId: m.userId };
        await call(`/teams/${encodeURIComponent(teamId)}/memberships`, "POST", {
          roles: safeRoles(m.roles), userId: m.userId,
        });
        result.membershipsAdded.push({ teamId, userId: m.userId });
        emptyTeam = undefined;
      }
    }
  } catch (error) {
    result.status = "failed";
    // Do not log server bodies: they can contain credentials or personal data.
    result.failures.push({ ...operation, status: error.status || null });
    if (emptyTeam) {
      try {
        const remaining = await listAll(call, `/teams/${encodeURIComponent(emptyTeam)}/memberships`, "memberships");
        if (remaining.length === 0) {
          await call(`/teams/${encodeURIComponent(emptyTeam)}`, "DELETE");
          result.teamsRemoved.push(emptyTeam);
        } else {
          result.failures.push({ action: "retain_nonempty_team", teamId: emptyTeam });
        }
      } catch (cleanupError) {
        result.failures.push({ action: "remove_empty_team", teamId: emptyTeam, status: cleanupError.status || null });
      }
    }
    result.requiresReview = true; // Failed requests may have committed before a transport error.
  }
  log(`apply result: ${JSON.stringify(result)}`);
  return result;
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
  if (!asJson) console.log(formatTeamPlan(plan, { mode }));

  if (apply) {
    report.result = await applyTeamPlan(call, plan, (m) => console.error(m), db);
    if (report.result.status !== "complete") process.exitCode = 1;
  } else {
    console.error("\nDry run only. Nothing was changed.");
  }
  if (asJson) console.log(JSON.stringify(report, null, 2));
  if (reportFile) fs.writeFileSync(reportFile, JSON.stringify(report, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(e.message || e);
    process.exit(1);
  });
}
