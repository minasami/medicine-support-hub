import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPANY_ADMIN_ROLE,
  callerMayProvision,
  claimProvisionFields,
  createWorkspaceStore,
  handleCompanyClaimRequest,
  notifyViaEdge,
  provisionApprovedCompanyWorkspace,
  rpcBody,
} from "./provision.js";

const admin = { $id: "admin-user", labels: ["admin"], email: "admin@example.com", memberships: [] };
const outsider = { $id: "user-2", labels: [], email: "person@example.com", memberships: [] };
const claimant = { $id: "user-claimant", labels: [], email: "rep@eva.example", memberships: [] };

const claim = {
  $id: "claim1",
  company_slug: "eva-pharma",
  company_name: "Eva Pharma",
  proposed_company_name: "Eva Pharma",
  company_type: "pharmaceutical_manufacturer",
  work_email: "rep@eva.example",
  user_id: "user-claimant",
  role_title: "owner",
  website: "https://eva.example",
  mobile_phone: "+201000000000",
};

function fields() {
  return {
    ...claimProvisionFields(claim),
    role: "super_owner",
    role_title: "owner",
  };
}

test("a non-admin cannot provision a workspace", () => {
  const store = createWorkspaceStore();
  assert.equal(callerMayProvision(outsider), false);
  assert.throws(
    () => provisionApprovedCompanyWorkspace(store, fields(), outsider),
    /platform administrators/,
  );
  assert.equal(store.orgs.length, 0);
  assert.equal(store.profiles.length, 0);
  assert.equal(store.members.length, 0);
});

test("provisioning is idempotent and always grants company_admin", () => {
  const store = createWorkspaceStore();
  const first = provisionApprovedCompanyWorkspace(store, fields(), admin);
  const second = provisionApprovedCompanyWorkspace(store, fields(), admin);
  assert.equal(first.role, COMPANY_ADMIN_ROLE);
  assert.equal(second.organization_id, first.organization_id);
  assert.equal(second.profile_id, first.profile_id);
  assert.equal(second.membership_id, first.membership_id);
  assert.equal(second.company_slug, "eva-pharma");
  assert.equal(store.orgs.length, 1);
  assert.equal(store.profiles.length, 1);
  assert.equal(store.members.length, 1);
  assert.equal(store.members[0].role, COMPANY_ADMIN_ROLE);
  assert.equal(store.profiles[0].company_type, "pharma_company");
  assert.equal(store.profiles[0].verification_status, "verified");
  assert.equal(store.profiles[0].is_public, true);

  const colleague = provisionApprovedCompanyWorkspace(
    store,
    { ...fields(), claimant_user_id: "user-other", claimant_email: "other@eva.example", work_email: "other@eva.example" },
    admin,
  );
  assert.equal(colleague.organization_id, first.organization_id);
  assert.equal(colleague.profile_id, first.profile_id);
  assert.equal(store.orgs.length, 1);
  assert.equal(store.profiles.length, 1);
  assert.equal(store.members.length, 2);
  assert.ok(store.members.every((member) => member.role === COMPANY_ADMIN_ROLE));
});

test("the review handler does not provision for a non-admin", async () => {
  let provisioned = 0;
  const result = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "review", decision: "approved", claimId: "claim1", role: "company_admin", jwt: "x".repeat(30) } },
    {
      fetchAccount: async () => outsider,
      getClaim: async () => claim,
      updateClaim: async () => {
        throw new Error("should not update");
      },
      provision: async () => {
        provisioned += 1;
        return {};
      },
      notify: async () => ({ sent: true }),
      listWorkspace: async () => [],
    },
  );
  assert.equal(result.status, 403);
  assert.equal(provisioned, 0);
});

test("approval provisions once per call, ignores a client role, and still succeeds when email throws", async () => {
  const store = createWorkspaceStore();
  const updates = [];
  let notified = 0;
  const deps = {
    fetchAccount: async () => admin,
    getClaim: async () => claim,
    updateClaim: async (_id, data) => {
      updates.push(data);
      return data;
    },
    provision: async (input) => {
      assert.equal(Object.hasOwn(input, "role"), false);
      assert.equal(input.role_title, undefined);
      return provisionApprovedCompanyWorkspace(store, input, admin);
    },
    notify: async () => {
      notified += 1;
      throw new Error("resend down");
    },
    log: () => {},
    listWorkspace: async () => [],
  };
  const body = {
    action: "review",
    decision: "approved",
    claimId: "claim1",
    role: "owner",
    reviewerNotes: "registry checked",
    jwt: "y".repeat(30),
  };
  const first = await handleCompanyClaimRequest({ method: "POST", body }, deps);
  const second = await handleCompanyClaimRequest({ method: "POST", body }, deps);
  assert.equal(first.status, 200);
  assert.equal(first.body.claim.role, COMPANY_ADMIN_ROLE);
  assert.equal(first.body.email.reason, "email_failed");
  assert.equal(second.body.claim.organization_id || second.body.claim.workspace_organization_id, first.body.claim.workspace_organization_id);
  assert.equal(store.members.length, 1);
  assert.equal(notified, 2);
  assert.equal(updates[0].status, "approved");
  assert.equal(updates[0].is_approved, true);
});

test("submit notify is claimant-only and does not provision", async () => {
  let provisioned = 0;
  let notified = 0;
  const denied = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "submitted", claimId: "claim1", jwt: "z".repeat(30) } },
    {
      fetchAccount: async () => outsider,
      getClaim: async () => claim,
      provision: async () => {
        provisioned += 1;
      },
      notify: async () => {
        notified += 1;
        return { sent: true };
      },
      updateClaim: async () => ({}),
      listWorkspace: async () => [],
    },
  );
  assert.equal(denied.status, 403);
  assert.equal(provisioned, 0);
  assert.equal(notified, 0);

  const allowed = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "submitted", claimId: "claim1", jwt: "z".repeat(30) } },
    {
      fetchAccount: async () => claimant,
      getClaim: async () => claim,
      provision: async () => {
        provisioned += 1;
      },
      notify: async () => ({ sent: false, reason: "email_not_configured" }),
      updateClaim: async () => ({}),
      listWorkspace: async () => [],
    },
  );
  assert.equal(allowed.status, 200);
  assert.equal(allowed.body.email.sent, false);
  assert.equal(provisioned, 0);
});

test("workspace listing uses the verified caller, not a body user id", async () => {
  let seen = null;
  const result = await handleCompanyClaimRequest(
    { method: "POST", body: { action: "workspace", userId: "someone-else", jwt: "w".repeat(30) } },
    {
      fetchAccount: async () => claimant,
      getClaim: async () => null,
      provision: async () => {
        throw new Error("no");
      },
      notify: async () => ({ sent: false }),
      updateClaim: async () => ({}),
      listWorkspace: async (account) => {
        seen = account.$id;
        return [{ id: "profile_1", organization_id: "org_1", company_slug: "eva-pharma", display_name: "Eva Pharma", verification_status: "verified", is_public: true, role: COMPANY_ADMIN_ROLE }];
      },
    },
  );
  assert.equal(result.status, 200);
  assert.equal(seen, claimant.$id);
  assert.equal(result.body.companies[0].role, COMPANY_ADMIN_ROLE);
});

test("missing email configuration does not call the provider", async () => {
  let called = 0;
  const result = await notifyViaEdge({}, "approved", claim, async () => {
    called += 1;
    return { ok: true, json: async () => ({ sent: true }) };
  });
  assert.equal(result.sent, false);
  assert.equal(result.reason, "email_not_configured");
  assert.equal(called, 0);
});

test("the rpc body has no role field", () => {
  const body = rpcBody(claimProvisionFields({ ...claim, role: "owner" }));
  assert.equal(Object.hasOwn(body, "role"), false);
  assert.equal(Object.hasOwn(body, "p_role"), false);
  assert.equal(body.p_claimant_user_id, "user-claimant");
  assert.equal(body.p_company_type, "pharmaceutical_manufacturer");
});

test("a failed approval email does not throw", async () => {
  let called = 0;
  const result = await notifyViaEdge(
    { RESEND_API_KEY: "re_test_key_1234567890", COMPANY_APPROVAL_FROM_EMAIL: "Meds Hub <claims@example.com>" },
    "approved",
    claim,
    async () => {
      called += 1;
      return { ok: false, json: async () => ({ message: "no" }) };
    },
  );
  assert.equal(called, 1);
  assert.equal(result.sent, false);
  assert.equal(result.reason, "email_failed");
});

test("the workspace function hardcodes company_admin and does not call Supabase", () => {
  const root = dirname(fileURLToPath(import.meta.url));
  const source = ["provision.js", "main.js", "workspace-actions.js"].map((name) => readFileSync(join(root, name), "utf8")).join("\n");
  assert.match(source, /Only platform administrators can provision a company workspace/);
  assert.match(source, /COMPANY_ADMIN_ROLE = "company_admin"/);
  assert.match(source, /role: COMPANY_ADMIN_ROLE/);
  assert.doesNotMatch(source, /supabase/i);
  assert.doesNotMatch(source, /p_role/);
  assert.match(source, /external_user_id|external/);
});
