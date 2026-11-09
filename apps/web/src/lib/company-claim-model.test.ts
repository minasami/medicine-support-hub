import assert from "node:assert/strict";
import test from "node:test";
import { grantsPublicRead } from "./claim-access.ts";
import {
  claimSubmitSucceeded,
  saveCompanyClaim,
  type ClaimWriteData,
} from "./company-claim-model.ts";

const input = {
  company_slug: "eva-pharma",
  company_name: "Eva Pharma",
  work_email: "Rep@Eva.Example",
  user_id: "spoofed-user",
  mobile_phone: "+201000000000",
  role_title: "Regulatory",
};

test("a saved claim is an Appwrite document id, not a local copy", async () => {
  let written: { id: string; data: ClaimWriteData; permissions: string[] } | null = null;
  const result = await saveCompanyClaim({
    userId: "contributor1",
    input,
    createDocument: async (id, data, permissions) => {
      written = { id, data, permissions };
      return { $id: "claimdoc1", $createdAt: "2026-11-09T00:00:00.000Z" };
    },
  });
  assert.equal(claimSubmitSucceeded(result), true);
  assert.equal(result.storage, "appwrite");
  assert.equal(result.claim.id, "claimdoc1");
  assert.equal(written?.data.user_id, "contributor1");
  assert.equal(written?.data.work_email, "rep@eva.example");
  assert.equal(written?.data.status, "pending");
  assert.equal(grantsPublicRead(written?.permissions || []), false);
  assert.ok(written?.permissions.includes('read("user:contributor1")'));
  assert.ok(written?.permissions.includes('read("label:admin")'));
});

test("a failed create is an error, never a successful local claim", async () => {
  await assert.rejects(
    () =>
      saveCompanyClaim({
        userId: "contributor1",
        input,
        createDocument: async () => {
          throw new Error("401 The current user is not authorized");
        },
      }),
    /not saved on the server/,
  );
  assert.equal(claimSubmitSucceeded({ storage: "localStorage", claim: { id: "claim_1" } }), false);
  assert.equal(claimSubmitSucceeded({ storage: "appwrite", claim: {} }), false);
  assert.equal(claimSubmitSucceeded(null), false);
});

test("create is not called when there is no signed-in user", async () => {
  let called = false;
  await assert.rejects(() =>
    saveCompanyClaim({
      userId: "",
      input,
      createDocument: async () => {
        called = true;
        return { $id: "should-not-exist" };
      },
    }),
  );
  assert.equal(called, false);
});
