import test from "node:test";
import assert from "node:assert/strict";
import { AppwriteUnsupportedError, resolveUnsupported } from "./appwrite-unsupported.ts";

test("unsupported writes are errors, never a success-looking []", () => {
  for (const m of ["POST", "PATCH", "PUT", "DELETE", "post"]) {
    const r = resolveUnsupported("/rest/v1/anything", m);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(r.error instanceof AppwriteUnsupportedError);
  }
});

test("unsupported reads on careers/professional paths are errors", () => {
  for (const p of ["/rest/v1/professional_job_posts?select=*", "/rest/v1/learning_paths", "/rest/v1/courses", "/rest/v1/employment_verification_requests"]) {
    assert.equal(resolveUnsupported(p, "GET").ok, false, p);
  }
});

test("other unsupported reads keep the legacy empty list", () => {
  const r = resolveUnsupported("/rest/v1/some_table?select=*");
  assert.deepEqual(r, { ok: true, value: [] });
});
