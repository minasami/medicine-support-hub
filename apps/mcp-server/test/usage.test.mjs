import assert from "node:assert/strict";
import test from "node:test";
import { appwriteReadUnits, quotaSubject } from "../src/usage.mjs";

test("quota subjects are stable, scoped, and do not expose raw identifiers", () => {
  const a = quotaSubject({ userId: "user-123" });
  const b = quotaSubject({ userId: "user-123" });
  assert.equal(a, b);
  assert.match(a, /^user:[0-9a-f]{64}$/);
  assert.ok(!a.includes("user-123"));
  assert.match(quotaSubject({ ip: "203.0.113.8" }), /^anon:[0-9a-f]{64}$/);
});

test("Appwrite read units follow rows returned", () => {
  assert.equal(appwriteReadUnits("getDocument", { $id: "x" }), 1);
  assert.equal(appwriteReadUnits("listDocuments", { documents: [{}, {}] }), 2);
  assert.equal(appwriteReadUnits("listDocuments", { documents: [] }), 1);
});
