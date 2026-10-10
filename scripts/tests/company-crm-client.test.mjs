import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
function client(enabled = true) {
  const source = fs
    .readFileSync(
      new URL("../../apps/web/src/lib/company-crm.ts", import.meta.url),
      "utf8",
    )
    .replace(
      "import.meta.env.VITE_COMPANY_CRM_ENABLED",
      JSON.stringify(enabled ? "true" : "false"),
    );
  const requests = [],
    module = { exports: {} };
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  vm.runInNewContext(code, {
    exports: module.exports,
    module,
    Number,
    Error,
    require: () => ({
      partnerRequest: async (action, payload) => {
        requests.push({ action, payload });
        return { id: "saved" };
      },
    }),
  });
  return { api: module.exports, requests };
}
test("CRM gate prevents requests before rollout", () => {
  const c = client(false);
  assert.throws(() => c.api.crmRequest("crm_list", "soul"), /not available/);
  assert.equal(c.requests.length, 0);
});
test("selected company cannot be overridden by form payload", async () => {
  const c = client();
  await c.api.crmRequest("crm_list", "soul", {
    company_profile_id: "other",
    resource: "accounts",
  });
  assert.equal(c.requests[0].payload.company_profile_id, "soul");
});
test("money uses exact integer minor units, including zero", () => {
  const c = client();
  for (const [input, result] of [
    ["0", 0],
    ["10.05", 1005],
    ["0.10", 10],
    [" 2.3 ", 230],
    ["10000000", 1000000000],
  ])
    assert.equal(c.api.moneyToMinor(input), result);
});
test("invalid or excessive money is rejected instead of rounded", () => {
  const c = client();
  for (const input of [
    "1.005",
    "-1",
    "NaN",
    "1e3",
    "",
    "10000001",
    "999999999999999999999",
  ])
    assert.throws(() => c.api.moneyToMinor(input));
});
