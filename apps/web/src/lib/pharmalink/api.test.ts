import test from "node:test";
import assert from "node:assert/strict";
import { createPharmalinkClient, PharmalinkApiError, canRecruit } from "./api.ts";
import { pharmalinkAwsEnabled } from "./flags.ts";

const res = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

test("flag is off by default (no env)", () => {
  assert.equal(pharmalinkAwsEnabled(), false);
});

test("sends the JWT as bearer and never sends identity fields", async () => {
  const calls: any[] = [];
  const c = createPharmalinkClient({ baseUrl: "https://api.example", fetchImpl: (async (url: string, init: RequestInit) => {
    calls.push({ url, init }); return res(201, { application: { id: "a1" } }); }) as any });
  assert.deepEqual(await c.apply("JWT", "job-1", "hi"), { id: "a1" });
  assert.equal(calls[0].url, "https://api.example/pharmalink/jobs/job-1/applications");
  assert.equal(calls[0].init.headers.authorization, "Bearer JWT");
  assert.deepEqual(JSON.parse(calls[0].init.body), { coverNote: "hi" });
});

test("errors are explicit, never an empty success", async () => {
  const c403 = createPharmalinkClient({ baseUrl: "https://x", fetchImpl: (async () => res(403, { code: "membership_revoked", error: "revoked" })) as any });
  await assert.rejects(c403.listCompanyApplications("J", "c1"), (e: any) => e instanceof PharmalinkApiError && e.status === 403 && e.code === "membership_revoked");
  const cBad = createPharmalinkClient({ baseUrl: "https://x", fetchImpl: (async () => res(200, {})) as any });
  await assert.rejects(cBad.listJobs(), (e: any) => e.code === "invalid_response");
  await assert.rejects(createPharmalinkClient({ baseUrl: null }).listJobs(), (e: any) => e.code === "not_configured");
  await assert.rejects(createPharmalinkClient({ baseUrl: "https://x" }).me(null), (e: any) => e.status === 401);
  assert.equal(canRecruit({ company_id: "c", company_name: "C", membership_role: "member", pharmalink_roles: [] }), false);
});
