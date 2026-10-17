import assert from "node:assert/strict";
import { test } from "node:test";
import { pharmacyTeamId, PHARMACY_TEAM_PREFIX } from "../rx-team-recovery.mjs";

test("pharmacy team ids are deterministic and bounded", () => {
  const id = "6aa69fd7002fba82c6dd";
  assert.equal(pharmacyTeamId(id), `${PHARMACY_TEAM_PREFIX}${id}`);
  assert.equal(pharmacyTeamId(""), null);
  assert.equal(pharmacyTeamId("../evil"), null);
});

test("client org sync must never mint pharmacy_ teams", async () => {
  // Mirror the guard in apps/web/src/lib/appwrite-teams-sync.ts
  function reserved(organizationId) {
    const cleanOrgId = (organizationId || "default").replace(/[^a-zA-Z0-9_-]/g, "_");
    const teamId = `team_${cleanOrgId}`.substring(0, 36);
    if (teamId.startsWith("pharmacy_") || cleanOrgId.startsWith("pharmacy_")) {
      return "skipped_pharmacy_prefix_reserved";
    }
    return "ok";
  }
  assert.equal(reserved("pharmacy_6aa69fd7002fba82c6dd"), "skipped_pharmacy_prefix_reserved");
  assert.equal(reserved("org_soulpharma"), "ok");
});
