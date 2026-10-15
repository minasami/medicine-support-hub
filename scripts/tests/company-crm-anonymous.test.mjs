import test from "node:test";
import assert from "node:assert/strict";
import { checkAnonymousCrm } from "../check-company-crm-anonymous.mjs";
const options = { endpoint: "https://example.test/v1", projectId: "staging" };
const response = (status, body) => ({ status, json: async () => body });
test("empty anonymous lists and hidden known documents pass without credentials", async () => {
  const calls = [];
  const result = await checkAnonymousCrm({
    ...options,
    samples: [{ collection: "crm_accounts", document: "confirmed-existing" }],
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return url.endsWith("/confirmed-existing")
        ? response(404, { type: "document_not_found" })
        : response(200, { total: 0, documents: [] });
    },
  });
  assert.equal(result.passed, true);
  assert.equal(calls.length, 9);
  for (const { init } of calls) {
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.deepEqual(Object.keys(init.headers).sort(), [
      "Accept",
      "X-Appwrite-Project",
    ]);
  }
});
test("public records or a nonzero count fail without reporting document data", async () => {
  const result = await checkAnonymousCrm({
    ...options,
    fetchImpl: async () =>
      response(200, { total: 1, documents: [{ private: "do-not-print" }] }),
  });
  assert.equal(result.passed, false);
  assert.equal(JSON.stringify(result).includes("do-not-print"), false);
});
test("missing collection and service errors cannot certify isolation", async () => {
  for (const [status, type] of [
    [404, "collection_not_found"],
    [500, "general_server_error"],
    [429, "general_rate_limit_exceeded"],
  ]) {
    const result = await checkAnonymousCrm({
      ...options,
      fetchImpl: async () => response(status, { type }),
    });
    assert.equal(result.passed, false);
  }
});
test("a readable known document fails", async () => {
  const result = await checkAnonymousCrm({
    ...options,
    samples: [{ collection: "crm_accounts", document: "known" }],
    fetchImpl: async (url) =>
      url.endsWith("/known")
        ? response(200, { sensitive: "hidden-from-report" })
        : response(200, { total: 0, documents: [] }),
  });
  assert.equal(result.passed, false);
  assert.equal(JSON.stringify(result).includes("hidden-from-report"), false);
});
test("explicit unauthorized responses pass", async () => {
  assert.equal(
    (
      await checkAnonymousCrm({
        ...options,
        fetchImpl: async () =>
          response(401, { type: "general_unauthorized_scope" }),
      })
    ).passed,
    true,
  );
});
test("rejects credential-bearing endpoints and missing project", async () => {
  for (const endpoint of [
    "http://example.test/v1",
    "https://user:secret@example.test/v1",
    "https://example.test/v1?key=secret",
  ])
    await assert.rejects(checkAnonymousCrm({ ...options, endpoint }));
  await assert.rejects(checkAnonymousCrm({ ...options, projectId: "" }));
});
