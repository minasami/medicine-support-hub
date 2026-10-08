import assert from "node:assert/strict";
import { test } from "node:test";
import { assertPartnerWriteSupported, submitPartnerRecord } from "./partner-submission.ts";

for (const collection of ["medicine_distribution_availability", "company_area_representatives", "company_representative_messages"]) {
  test(`${collection}: Appwrite writes fail explicitly`, () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      assert.throws(() => assertPartnerWriteSupported(`/rest/v1/${collection}?id=eq.test`, method, true), /has not been saved/);
    }
  });
}
test("existing reads, other writes, and Supabase mode are unaffected", () => {
  assert.doesNotThrow(() => assertPartnerWriteSupported("/rest/v1/company_area_representatives", "GET", true));
  assert.doesNotThrow(() => assertPartnerWriteSupported("/rest/v1/medicines", "POST", true));
  assert.doesNotThrow(() => assertPartnerWriteSupported("/rest/v1/medicine_distribution_availability", "POST", false));
});
test("confirmed submission requests a persisted row and returns its receipt", async () => {
  const payload = { medicine_name: "Partner product", company_profile_id: "company-1" };
  let calls = 0;
  const receipt = await submitPartnerRecord(async <T>(path: string, init?: RequestInit) => {
    calls++;
    assert.equal(path, "/rest/v1/medicine_distribution_availability");
    assert.equal(init?.method, "POST");
    assert.deepEqual(init?.headers, { Prefer: "return=representation" });
    assert.deepEqual(JSON.parse(String(init?.body)), payload);
    return [{ id: "record-123" }] as T;
  }, "medicine_distribution_availability", payload);
  assert.equal(receipt, "record-123");
  assert.equal(calls, 1);
});
for (const result of [[], null, {}, [{ id: "" }], [{ id: 12 }], [{ id: " " }], [{ id: "one" }, { id: "two" }]]) {
  test(`unconfirmed response ${JSON.stringify(result)} never reports success`, async () => {
    await assert.rejects(submitPartnerRecord(async <T>() => result as T, "company_area_representatives", {}), /could not confirm/);
  });
}
test("backend failure is propagated without retrying a write", async () => {
  let calls = 0;
  await assert.rejects(submitPartnerRecord(async () => {
    calls++;
    throw new Error("Permission denied");
  }, "company_representative_messages", {}), /Permission denied/);
  assert.equal(calls, 1);
});
test("unknown services are rejected before calling a backend", async () => {
  let called = false;
  await assert.rejects(submitPartnerRecord(async <T>() => { called = true; return [] as T; }, "unknown", {}), /Unknown/);
  assert.equal(called, false);
});
