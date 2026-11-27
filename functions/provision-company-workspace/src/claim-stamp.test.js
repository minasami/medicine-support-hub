import assert from "node:assert/strict";
import test from "node:test";
import { assertAppwritePermissions } from "../../../scripts/tests/appwrite-permission-rules.mjs";
import {
  stampedClaimPermissions,
  stampedProofFilePermissions,
} from "../../../apps/web/src/lib/claim-access.ts";
import {
  claimReviewerRoles,
  claimStampPermissions,
  proofFileStampPermissions,
  stampClaimAccess,
} from "./claim-stamp.js";
import { handleCompanyClaimRequest } from "./provision.js";
import { createAppwriteClient } from "./appwrite-db.js";

const BUCKET = "company_claim_proofs";
const OWNER = "claimant1";

function fixture({ claim, file } = {}) {
  const state = {
    claim: claim === undefined
      ? { $id: "claim1", user_id: OWNER, status: "pending", is_approved: false, proof_file_id: "file1" }
      : claim,
    file: file === undefined ? { $id: "file1", $permissions: [`read("user:${OWNER}")`, `update("user:${OWNER}")`, `delete("user:${OWNER}")`] } : file,
    claimPerms: null,
    filePerms: null,
    calls: [],
  };
  const io = {
    bucketId: BUCKET,
    getClaim: async (id) => (state.claim && state.claim.$id === id ? state.claim : null),
    getFile: async (bucket, id) => {
      assert.equal(bucket, BUCKET);
      return state.file && state.file.$id === id ? state.file : null;
    },
    updateFilePermissions: async (bucket, id, permissions) => {
      state.calls.push("file");
      state.filePerms = permissions;
    },
    updateClaimPermissions: async (id, permissions) => {
      state.calls.push("claim");
      state.claimPerms = permissions;
    },
  };
  return { state, io };
}

const claimant = { $id: OWNER };
const call = (body, deps) => handleCompanyClaimRequest({ method: "POST", body: JSON.stringify(body), headers: {} }, deps);

test("stamping adds reviewer access to the proof file and the claim, and never public read", async () => {
  const { state, io } = fixture();
  const out = await stampClaimAccess(io, claimant, { claimId: "claim1" });
  assert.deepEqual(out, { claim_id: "claim1", proof_file_id: "file1", file_stamped: true, claim_stamped: true });
  assert.deepEqual(state.calls, ["file", "claim"], "file first so a claim never shows before its proof is readable");
  for (const perms of [state.filePerms, state.claimPerms]) {
    assertAppwritePermissions(perms);
    assert.equal(perms.some((p) => /"(any|users|guests)"/.test(p)), false);
    assert.ok(perms.includes(`read("user:${OWNER}")`));
    assert.ok(perms.includes('read("label:admin")'));
    assert.ok(perms.includes('read("label:reviewer")'));
    assert.ok(perms.includes('read("team:6a69695400002dade84d")'));
    assert.ok(perms.includes('read("user:6a6c9bf7001a0db7fa4e")'));
    assert.ok(perms.includes('read("user:6a6306760014d22851d8")'));
  }
  assert.ok(state.claimPerms.includes('update("label:reviewer")'));
  assert.equal(state.claimPerms.includes(`update("user:${OWNER}")`), false, "claimant cannot edit the claim status");
  assert.equal(state.filePerms.some((p) => /^update\("(label|team)/.test(p)), false);
});

test("the function and the web client build the same ACLs, so reviewers see claims as before", () => {
  assert.deepEqual([...claimStampPermissions(OWNER)].sort(), [...stampedClaimPermissions(OWNER)].sort());
  assert.deepEqual([...proofFileStampPermissions(OWNER)].sort(), [...stampedProofFilePermissions(OWNER)].sort());
});

test("stamping is repeatable", async () => {
  const { state, io } = fixture();
  await stampClaimAccess(io, claimant, { claimId: "claim1" });
  const first = [state.claimPerms, state.filePerms];
  await stampClaimAccess(io, claimant, { claimId: "claim1", fileId: "file1" });
  assert.deepEqual([state.claimPerms, state.filePerms], first);
});

test("only the claimant can stamp their claim", async () => {
  const { state, io } = fixture();
  await assert.rejects(() => stampClaimAccess(io, { $id: "someoneelse" }, { claimId: "claim1" }), { status: 403 });
  await assert.rejects(() => stampClaimAccess(io, null, { claimId: "claim1" }), { status: 401 });
  assert.deepEqual(state.calls, []);
});

test("a claim, id or file that does not check out is refused without writes", async () => {
  const missing = fixture({ claim: null });
  await assert.rejects(() => stampClaimAccess(missing.io, claimant, { claimId: "claim1" }), { status: 404 });
  const badId = fixture();
  await assert.rejects(() => stampClaimAccess(badId.io, claimant, { claimId: "bad id/../" }), { status: 400 });

  const otherFile = fixture({ file: { $id: "file1", $permissions: ['read("user:victim")'] } });
  await assert.rejects(() => stampClaimAccess(otherFile.io, claimant, { claimId: "claim1" }), { status: 403 });
  assert.deepEqual(otherFile.state.calls, []);

  const mismatch = fixture();
  await assert.rejects(() => stampClaimAccess(mismatch.io, claimant, { claimId: "claim1", fileId: "file2" }), { status: 400 });

  const noFile = fixture({ file: null });
  await assert.rejects(() => stampClaimAccess(noFile.io, claimant, { claimId: "claim1" }), { status: 404 });
  assert.deepEqual(noFile.state.calls, []);

  for (const claim of [
    { $id: "claim1", user_id: OWNER, status: "approved", is_approved: true, proof_file_id: "file1" },
    { $id: "claim1", user_id: OWNER, status: "rejected", is_approved: false, proof_file_id: "file1" },
  ]) {
    const reviewed = fixture({ claim });
    await assert.rejects(() => stampClaimAccess(reviewed.io, claimant, { claimId: "claim1" }), { status: 409 });
    assert.deepEqual(reviewed.state.calls, []);
  }
});

test("the proof id can come from the reviewer-visible note fallback", async () => {
  const { state, io } = fixture({
    claim: { $id: "claim1", user_id: OWNER, status: "pending", notes: "Called\nproof_file_id=file1" },
  });
  const out = await stampClaimAccess(io, claimant, { claimId: "claim1" });
  assert.equal(out.proof_file_id, "file1");
  assert.equal(state.calls.length, 2);
});

test("a storage failure surfaces the real Appwrite reason and leaves the claim unstamped", async () => {
  const { state, io } = fixture();
  io.updateFilePermissions = async () => {
    const err = new Error("The current user is not authorized to perform the requested action.");
    err.status = 401;
    throw err;
  };
  await assert.rejects(
    () => stampClaimAccess(io, claimant, { claimId: "claim1" }),
    (err) => err.status === 401 && /proof file.*not authorized/s.test(err.message),
  );
  assert.deepEqual(state.calls, []);
});

test("a claim write failure after the file was stamped is reported and retryable", async () => {
  const { state, io } = fixture();
  let fail = true;
  const original = io.updateClaimPermissions;
  io.updateClaimPermissions = async (...args) => {
    if (fail) throw new Error("Server error");
    return original(...args);
  };
  await assert.rejects(() => stampClaimAccess(io, claimant, { claimId: "claim1" }), /added to the claim\. Server error/);
  fail = false;
  await stampClaimAccess(io, claimant, { claimId: "claim1" });
  assert.deepEqual(state.calls, ["file", "file", "claim"]);
});

test("extra reviewer ids come from CLAIM_REVIEWER_USER_IDS and invalid ones are dropped", () => {
  const roles = claimReviewerRoles({ CLAIM_REVIEWER_USER_IDS: "extra1, bad id, ../x" });
  assert.ok(roles.includes("user:extra1"));
  assert.equal(roles.some((role) => /bad|\.\./.test(role)), false);
  assertAppwritePermissions(claimStampPermissions(OWNER, { CLAIM_REVIEWER_USER_IDS: "extra1" }));
});

test("the function action needs a signed-in caller and returns the server reason on failure", async () => {
  const { io } = fixture();
  const deps = {
    fetchAccount: async () => claimant,
    stampClaimAccess: (account, body) => stampClaimAccess(io, account, body),
  };
  const ok = await call({ action: "stamp_claim_access", claimId: "claim1", jwt: "j".repeat(30) }, deps);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.claim_stamped, true);
  const anon = await call({ action: "stamp_claim_access", claimId: "claim1" }, { ...deps, fetchAccount: async () => null });
  assert.equal(anon.status, 401);
  const wrong = await call({ action: "stamp_claim_access", claimId: "claim1", jwt: "j".repeat(30) }, { ...deps, fetchAccount: async () => ({ $id: "nope" }) });
  assert.equal(wrong.status, 403);
  assert.match(wrong.body.error, /Only the claimant/);
  const unwired = await call({ action: "stamp_claim_access", claimId: "claim1", jwt: "j".repeat(30) }, { fetchAccount: async () => claimant });
  assert.equal(unwired.status, 503);
});

test("a read-only grantee cannot take over someone else's proof file by claiming it", async () => {
  const stamped = [
    'read("user:victim")', 'update("user:victim")', 'delete("user:victim")',
    'read("label:admin")', `read("user:${OWNER}")`,
  ];
  const takeover = fixture({ file: { $id: "file1", $permissions: stamped } });
  await assert.rejects(() => stampClaimAccess(takeover.io, claimant, { claimId: "claim1" }), { status: 403 });
  const readOnly = fixture({ file: { $id: "file1", $permissions: [`read("user:${OWNER}")`] } });
  await assert.rejects(() => stampClaimAccess(readOnly.io, claimant, { claimId: "claim1" }), { status: 403 });
  const shared = fixture({ file: { $id: "file1", $permissions: [
    `read("user:${OWNER}")`, `update("user:${OWNER}")`, `delete("user:${OWNER}")`, 'update("user:other")',
  ] } });
  await assert.rejects(() => stampClaimAccess(shared.io, claimant, { claimId: "claim1" }), { status: 403 });
  for (const f of [takeover, readOnly, shared]) assert.deepEqual(f.state.calls, []);
});

test("an already stamped file can be stamped again by its owner", async () => {
  const { state, io } = fixture();
  await stampClaimAccess(io, claimant, { claimId: "claim1" });
  state.file = { $id: "file1", $permissions: state.filePerms };
  await stampClaimAccess(io, claimant, { claimId: "claim1" });
  assert.deepEqual(state.calls, ["file", "claim", "file", "claim"]);
});

test("claims without a proof file, with an invalid proof id, or with an unreadable claim are handled", async () => {
  const none = fixture({ claim: { $id: "claim1", user_id: OWNER, status: "pending" } });
  const out = await stampClaimAccess(none.io, claimant, { claimId: "claim1" });
  assert.deepEqual(out, { claim_id: "claim1", proof_file_id: null, file_stamped: false, claim_stamped: true });
  assert.deepEqual(none.state.calls, ["claim"]);
  const noneWithFile = fixture({ claim: { $id: "claim1", user_id: OWNER, status: "pending" } });
  await assert.rejects(() => stampClaimAccess(noneWithFile.io, claimant, { claimId: "claim1", fileId: "file1" }), { status: 400 });

  const bad = fixture({ claim: { $id: "claim1", user_id: OWNER, status: "pending", proof_file_id: "../bad" } });
  await assert.rejects(() => stampClaimAccess(bad.io, claimant, { claimId: "claim1" }), { status: 400 });
  assert.deepEqual(bad.state.calls, []);

  const broken = fixture();
  broken.io.getClaim = async () => {
    const err = new Error(`Appwrite down ${"x".repeat(900)}`);
    err.status = 500;
    throw err;
  };
  await assert.rejects(
    () => stampClaimAccess(broken.io, claimant, { claimId: "claim1" }),
    (err) => err.status === 500 && err.message.length < 400,
  );
});

test("when the proof column is missing the appended marker wins over an applicant line", async () => {
  const { io } = fixture({
    claim: { $id: "claim1", user_id: OWNER, status: "pending", notes: "proof_file_id=fake\nproof_file_id=file1" },
  });
  const out = await stampClaimAccess(io, claimant, { claimId: "claim1" });
  assert.equal(out.proof_file_id, "file1");
});

test("storage helpers call the Appwrite REST endpoints with the right shape", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith("/files/missing")) {
      return { ok: false, status: 404, text: async () => JSON.stringify({ message: "not found" }) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ $id: "file1", $permissions: [] }) };
  };
  const client = createAppwriteClient({ endpoint: "https://x.example/v1", project: "p", key: "k", fetchImpl });
  assert.equal(await client.storage.getFile(BUCKET, "missing"), null);
  await client.storage.getFile(BUCKET, "file1");
  await client.storage.updateFilePermissions(BUCKET, "file1", ['read("user:a")']);
  assert.deepEqual(calls.map((c) => [c.method, c.url.replace("https://x.example/v1", "")]), [
    ["GET", `/storage/buckets/${BUCKET}/files/missing`],
    ["GET", `/storage/buckets/${BUCKET}/files/file1`],
    ["PUT", `/storage/buckets/${BUCKET}/files/file1`],
  ]);
  assert.deepEqual(calls[2].body, { permissions: ['read("user:a")'] });
});
