import test from "node:test";
import assert from "node:assert/strict";
import { buildTeamPlan, pharmacyTeamId, formatTeamPlan } from "../rx-team-recovery.mjs";

test("pharmacyTeamId validates ids", () => {
  assert.equal(pharmacyTeamId("6aa69fd7000f29aebc40"), "pharmacy_6aa69fd7000f29aebc40");
  assert.equal(pharmacyTeamId(""), null);
  assert.equal(pharmacyTeamId("../x"), null);
});

test("buildTeamPlan detects missing pharmacy teams and scope gaps", () => {
  const plan = buildTeamPlan({
    pharmacies: [
      { $id: "6aa69fd7000f29aebc40", name: "Nile" },
      { $id: "6aa69fd7002fba82c6dd", name: "Maadi" },
    ],
    teams: [
      { $id: "pharmacy_6aa69fd7000f29aebc40", name: "Nile", total: 2 },
      { $id: "verified_pharmacists", name: "Verified Pharmacists", total: 2 },
      { $id: "team_org_soulpharma", name: "Soul Pharma", total: 1 },
    ],
    memberships: {
      pharmacy_6aa69fd7000f29aebc40: [{ userId: "u1", roles: ["pharmacist"] }],
      team_org_soulpharma: [{ userId: "owner1", roles: ["owner"] }],
    },
    function_scopes_live: {
      "rx-order-service": ["documents.read", "teams.read"],
      "pharmacy-update-quote": [],
      "submit-annotation": ["documents.read"],
    },
  }, { legacyMap: { team_org_soulpharma: "6aa69fd7002fba82c6dd" } });

  assert.equal(plan.totals.teamsMissing, 1);
  assert.equal(plan.teamsToCreate[0].teamId, "pharmacy_6aa69fd7002fba82c6dd");
  assert.equal(plan.membershipsToAdd.length, 1);
  assert.equal(plan.membershipsToAdd[0].userId, "owner1");
  assert.equal(plan.scopeGaps.length, 2);
  const text = formatTeamPlan(plan, { mode: "DRY RUN" });
  assert.match(text, /teamsMissing=1/);
});
