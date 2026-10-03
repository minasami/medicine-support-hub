import { test } from "node:test";
import assert from "node:assert/strict";
import handler from "./main.js";
import publicHandler from "./public.js";
const makeReq = (path, extra = {}) => ({
  method: "POST",
  headers: { "x-appwrite-key": "test-runtime-key" },
  bodyJson: { path, method: "GET" },
  ...extra,
});
const res = { json: (body, status = 200) => ({ body, status }) };
process.env.APPWRITE_FUNCTION_API_ENDPOINT = "https://test.invalid/v1";
process.env.APPWRITE_FUNCTION_PROJECT_ID = "test";
test("private service rejects unauthenticated and spoofed user IDs before database access", async (t) => {
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("Must not fetch");
  });
  for (const headers of [
    { "x-appwrite-key": "test" },
    { "x-appwrite-key": "test", "x-appwrite-user-id": "victim" },
  ]) {
    const result = await handler({
      req: makeReq("/rest/v1/professional_profiles", { headers }),
      res,
      error: () => {},
    });
    assert.equal(result.status, 401);
  }
});
test("invalid JWT never becomes an authenticated actor or silently falls back to guest", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    seen.push(url);
    assert.equal(options.headers["X-Appwrite-Key"], undefined);
    return new Response("{}", { status: 401 });
  });
  const result = await handler({
    req: makeReq("/rest/v1/professional_profiles", {
      headers: { "x-appwrite-key": "test", authorization: "Bearer invalid" },
    }),
    res,
    error: () => {},
  });
  assert.equal(result.status, 401);
  assert.deepEqual(seen, ["https://test.invalid/v1/account"]);
});
test("public function rejects private reads, mutations and URL-normalization tricks", async (t) => {
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("Must not fetch");
  });
  for (const bodyJson of [
    { path: "/rest/v1/professional_profiles" },
    { path: "/rest/v1/professional_job_posts", method: "POST" },
    { path: "/rest/v1/professional_job_posts/../professional_profiles" },
  ]) {
    assert.equal(
      (await publicHandler({ req: makeReq("", { bodyJson }), res })).status,
      403,
    );
  }
});
test("public function only returns catalog projection and never uses write requests", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.method, undefined);
    const documents = url.includes("company_profiles")
      ? [
          {
            $id: "co",
            display_name: "Company",
            company_slug: "company",
            verification_status: "verified",
            is_public: true,
          },
        ]
      : [
          {
            $id: "j",
            kind: "job",
            owner: "recruiter",
            org: "co",
            parent: "",
            status: "published",
            payload: JSON.stringify({
              title: "Job",
              posted_by: "private-user-id",
            }),
          },
        ];
    return new Response(JSON.stringify({ documents }));
  });
  const result = await publicHandler({
    req: makeReq("/rest/v1/professional_job_posts"),
    res,
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.data[0].title, "Job");
  assert.equal(result.body.data[0].posted_by, undefined);
});
test("failed writes roll back and return conflict, never false success", async (t) => {
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url.endsWith("/account"))
      return new Response(JSON.stringify({ $id: "alice", status: true }));
    if (url.endsWith("/transactions"))
      return new Response(JSON.stringify({ $id: "tx" }));
    if (url.endsWith("/transactions/tx")) {
      writes.push(JSON.parse(options.body));
      return new Response("{}");
    }
    return new Response("{}", { status: 409 });
  });
  const bodyJson = {
    path: "/rest/v1/professional_profiles",
    method: "POST",
    data: {
      full_name: "Alice",
      professional_type: "pharmacist",
      years_experience: 0,
      skills: [],
      open_to_work: true,
      visibility: "private",
    },
  };
  const result = await handler({
    req: makeReq("", {
      bodyJson,
      headers: { "x-appwrite-key": "test", authorization: "Bearer valid-test" },
    }),
    res,
    error: () => {},
  });
  assert.equal(result.status, 409);
  assert.deepEqual(writes, [{ rollback: true }]);
});
