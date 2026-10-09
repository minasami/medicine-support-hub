import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = fs.readFileSync(new URL("../../apps/web/src/lib/partner-service.ts", import.meta.url), "utf8");
function client({ enabled = true, result = { success: true, id: "saved-1" }, status = 201, jwtFailure = false } = {}) {
  let calls = 0, jwtCalls = 0;
  const requests = [];
  const input = source.replace("import.meta.env.VITE_PARTNER_SERVICE_ENABLED", JSON.stringify(enabled ? "true" : "false"));
  const code = ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    exports: module.exports, module, Date, Map, URLSearchParams, JSON, Error,
    require: name => {
      if (name === "appwrite") return { ExecutionMethod: { POST: "POST" } };
      if (name === "@/lib/appwrite") return {
        account: { createJWT: async () => { jwtCalls++; if (jwtFailure) throw new Error("Sign in required"); return { jwt: "session-jwt" }; } },
        functions: { createExecution: async (...args) => {
          calls++; requests.push(JSON.parse(args[1]));
          return { responseStatusCode: status, responseBody: typeof result === "string" ? result : JSON.stringify(result) };
        } },
      };
      throw new Error("Unexpected module");
    },
  });
  return { api: module.exports, requests, calls: () => calls, jwtCalls: () => jwtCalls };
}
test("disabled service makes no function call", async () => {
  const c = client({ enabled: false }); await assert.rejects(c.api.partnerRequest("submit_availability"), /not available/); assert.equal(c.calls(), 0);
});
test("submission uses session JWT and server action, overriding client claims", async () => {
  const c = client();
  const rows = await c.api.partnerCompatibilityFetch("/rest/v1/medicine_distribution_availability", { method: "POST", body: JSON.stringify({ company_profile_id: "soul-pharma", jwt: "spoof", action: "review" }) });
  assert.equal(rows[0].id, "saved-1"); assert.equal(c.requests[0].action, "submit_availability"); assert.equal(c.requests[0].jwt, "session-jwt"); assert.equal(c.calls(), 1);
});
test("failed JWT creation never executes a submission", async () => {
  const c = client({ jwtFailure: true }); await assert.rejects(c.api.partnerRequest("submit_availability"), /Sign in required/); assert.equal(c.calls(), 0);
});
for (const config of [{ result: { success: false, error: "Access denied" } }, { result: { success: true }, status: 403 }, { result: "{}" }, { result: "bad json" }]) {
  test("function failure is never a saved-record confirmation: " + JSON.stringify(config), async () => {
    const c = client(config); await assert.rejects(c.api.partnerCompatibilityFetch("/rest/v1/company_area_representatives", { method: "POST", body: "{}" })); assert.equal(c.calls(), 1);
  });
}
test("successful function without record ID is rejected", async () => {
  const c = client({ result: { success: true } }); await assert.rejects(c.api.partnerCompatibilityFetch("/rest/v1/company_representative_messages", { method: "POST", body: "{}" }), /confirm a saved record/);
});
test("two public categories share one bounded service request and need no JWT", async () => {
  const c = client({ result: { success: true, availability: [{ id: "availability-1" }], representatives: [{ id: "rep-1" }] }, status: 200 });
  const [a, r] = await Promise.all([
    c.api.partnerCompatibilityFetch("/rest/v1/medicine_distribution_availability?company_profile_id=eq.soul-pharma", {}),
    c.api.partnerCompatibilityFetch("/rest/v1/company_area_representatives?company_profile_id=eq.soul-pharma", {}),
  ]);
  assert.equal(a[0].id, "availability-1"); assert.equal(r[0].id, "rep-1"); assert.equal(c.calls(), 1); assert.equal(c.jwtCalls(), 0);
});
test("failed public requests are evicted rather than cached as empty data", async () => {
  const c = client({ result: { success: false, error: "Unavailable" } });
  await assert.rejects(c.api.loadPartnerPublic("soul-pharma")); await assert.rejects(c.api.loadPartnerPublic("soul-pharma")); assert.equal(c.calls(), 2);
});
test("partner routing does not intercept catalog or unrelated collections", () => {
  const c = client(); assert.equal(c.api.isPartnerPath("/rest/v1/medicines"), false); assert.equal(c.api.isPartnerPath("/rest/v1/company_representative_messages?select=id"), true);
});
