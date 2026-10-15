import test from "node:test";
import assert from "node:assert/strict";
import { checkSignedInCrm } from "../check-company-crm-signed-in.mjs";
const config = {
  endpoint: "https://example.test/v1",
  projectId: "staging",
  jwt: "synthetic-test-token",
  expectedUserId: "synthetic-user",
  samples: [{ collection: "crm_accounts", document: "known" }],
};
const response = (status, body) => ({ status, json: async () => body });
test("valid identity is checked before signed-in private reads", async () => {
  const calls = [];
  const result = await checkSignedInCrm({
    ...config,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return url.endsWith("/account")
        ? response(200, { $id: config.expectedUserId })
        : url.endsWith("/known")
          ? response(404, { type: "document_not_found" })
          : response(200, { total: 0, documents: [] });
    },
  });
  assert.equal(result.passed, true);
  assert.equal(result.identityVerified, true);
  assert.equal(result.access, "signed-in-direct-database");
  assert.equal(calls.length, 11);
  assert.equal(calls[0].url.endsWith("/account"), true);
  for (const { init } of calls) {
    assert.equal(init.headers["X-Appwrite-JWT"], config.jwt);
    assert.equal(init.method, "GET");
    assert.equal(init.credentials, "omit");
  }
  assert.equal(JSON.stringify(result).includes(config.jwt), false);
});
test("expired token and wrong user stop before any business read", async () => {
  for (const [status, id] of [
    [401, undefined],
    [200, "other-user"],
  ]) {
    let calls = 0;
    await assert.rejects(
      checkSignedInCrm({
        ...config,
        fetchImpl: async () => {
          calls++;
          return response(status, { $id: id });
        },
      }),
    );
    assert.equal(calls, 1);
  }
});
test("signed-in access to a raw document is a failure", async () => {
  const result = await checkSignedInCrm({
    ...config,
    fetchImpl: async (url) =>
      url.endsWith("/account")
        ? response(200, { $id: config.expectedUserId })
        : url.endsWith("/known")
          ? response(200, { secret: "never-log" })
          : response(200, { total: 0, documents: [] }),
  });
  assert.equal(result.passed, false);
  assert.equal(JSON.stringify(result).includes("never-log"), false);
});

test("identity expiration during probes cannot certify signed-in isolation", async () => {
  let identities = 0;
  await assert.rejects(
    checkSignedInCrm({
      ...config,
      fetchImpl: async (url) => {
        if (url.endsWith("/account"))
          return ++identities === 1
            ? response(200, { $id: config.expectedUserId })
            : response(401, { type: "general_unauthorized_scope" });
        return response(200, { total: 0, documents: [] });
      },
    }),
  );
});
