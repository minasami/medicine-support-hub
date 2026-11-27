import assert from "node:assert/strict";
import test from "node:test";
import { grantsPublicRead } from "./claim-access.ts";
import {
  applicantNotes,
  claimSubmitSucceeded,
  proofFileAccepted,
  proofFileIdFromClaim,
  proofFilePermissions,
  proofFileRejection,
  safeErrorDetail,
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
  assert.deepEqual(written?.permissions, ['read("user:contributor1")']);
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

test("proof files are uploaded with the claimant's own access only", async () => {
  const permissions = proofFilePermissions("contributor1");
  assert.equal(grantsPublicRead(permissions), false);
  assert.deepEqual(permissions, [
    'read("user:contributor1")',
    'update("user:contributor1")',
    'delete("user:contributor1")',
  ]);
  assert.equal(permissions.some((permission) => /label:|team:/.test(permission)), false);
  assert.equal(proofFileAccepted({ name: "registry.pdf", type: "application/pdf", size: 1200 }), true);
  assert.equal(proofFileAccepted({ name: "notes.txt", type: "text/plain", size: 1200 }), false);
  assert.equal(proofFileAccepted({ name: "registry.pdf", type: "application/pdf", size: 11 * 1024 * 1024 }), false);

  let written: ClaimWriteData | null = null;
  const result = await saveCompanyClaim({
    userId: "contributor1",
    input: { ...input, proof_file_id: "file123", proof_file_name: "registry.pdf" },
    createDocument: async (_id, data) => {
      written = data;
      return { $id: "claimdoc2" };
    },
  });
  assert.equal(claimSubmitSucceeded(result), true);
  assert.equal(written?.proof_file_id, "file123");
  assert.equal(written?.proof_file_name, "registry.pdf");
});

test("a missing proof column falls back to a reviewer-visible note", async () => {
  const writes: ClaimWriteData[] = [];
  const result = await saveCompanyClaim({
    userId: "contributor1",
    input: { ...input, proof_file_id: "file123", notes: "Called the registry" },
    createDocument: async (_id, data) => {
      writes.push(data);
      if (writes.length === 1) throw new Error('Unknown attribute: "proof_file_id"');
      return { $id: "claimdoc3" };
    },
  });
  assert.equal(result.claim.id, "claimdoc3");
  assert.equal(writes[1].proof_file_id, undefined);
  assert.match(writes[1].notes, /proof_file_id=file123/);
  assert.equal(proofFileIdFromClaim({ notes: writes[1].notes }), "file123");
  assert.equal(applicantNotes(writes[1].notes), "Called the registry");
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

test("a refused proof file says why, and an Appwrite error reaches the page without secrets", () => {
  assert.match(proofFileRejection({ name: "notes.txt", type: "text/plain", size: 10 }) || "", /type is not allowed/);
  assert.match(proofFileRejection({ name: "a.png", type: "image/png", size: 0 }) || "", /empty/);
  assert.match(proofFileRejection({ name: "a.png", type: "image/png", size: 11 * 1024 * 1024 }) || "", /10 MB/);
  assert.match(proofFileRejection({ name: "a.png", type: "text/html", size: 10 }) || "", /not recognized/);
  assert.equal(proofFileRejection({ name: "a.png", type: "image/png", size: 30000 }), null);

  const real = new Error("The current user is not authorized to perform the requested action.");
  assert.equal(safeErrorDetail(real), "The current user is not authorized to perform the requested action.");
  const jwt = `${"a".repeat(30)}.${"b".repeat(30)}.${"c".repeat(30)}`;
  assert.equal(safeErrorDetail(new Error(`bad token ${jwt}`)).includes(jwt), false);
  assert.equal(safeErrorDetail(new Error("x".repeat(900))).length, 300);
  assert.equal(safeErrorDetail(undefined), "");
});
