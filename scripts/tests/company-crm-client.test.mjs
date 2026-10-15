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

function lossAdapter(
  request,
  env = {
    VITE_APPWRITE_PROJECT_ID: "6acaa7f2000198cca9e7",
    VITE_APPWRITE_ENDPOINT: "https://fra.cloud.appwrite.io/v1",
  },
) {
  const source = fs
    .readFileSync(
      new URL(
        "../../apps/web/src/__fixtures__/company-crm-response-loss.ts",
        import.meta.url,
      ),
      "utf8",
    )
    .replaceAll("import.meta.env", JSON.stringify(env));
  const module = { exports: {} };
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  vm.runInNewContext(code, {
    exports: module.exports,
    module,
    Error,
    require: () => ({ crmRequest: request }),
  });
  return module.exports;
}
test("response-loss harness refuses a production project or alternate endpoint before any request", async () => {
  for (const env of [
    {
      VITE_APPWRITE_PROJECT_ID: "production",
      VITE_APPWRITE_ENDPOINT: "https://fra.cloud.appwrite.io/v1",
    },
    {
      VITE_APPWRITE_PROJECT_ID: "6acaa7f2000198cca9e7",
      VITE_APPWRITE_ENDPOINT: "https://other.example.test/v1",
    },
  ]) {
    let calls = 0;
    const api = lossAdapter(async () => {
      calls++;
    }, env);
    await assert.rejects(
      api.crmRequest("crm_record_payment", "synthetic", {
        request_id: "retry-1",
      }),
      /restricted/,
    );
    assert.equal(calls, 0);
  }
});
test("response loss occurs only after the backend has confirmed the save", async () => {
  let confirm;
  let committed = false;
  const api = lossAdapter(
    () =>
      new Promise((resolve) => {
        confirm = () => {
          committed = true;
          resolve({ id: "retry-1" });
        };
      }),
  );
  api.armResponseLoss();
  const result = api.crmRequest("crm_record_payment", "synthetic", {
    request_id: "retry-1",
  });
  assert.equal(committed, false);
  assert.equal(api.responseLossTrace().length, 0);
  const rejected = assert.rejects(result, /Injected response loss/);
  confirm();
  await rejected;
  assert.equal(committed, true);
  assert.equal(api.responseLossTrace()[0].receipt, "retry-1");
});
test("reference reads do not consume the armed loss and unchanged retry forwards the same ID", async () => {
  const calls = [];
  const api = lossAdapter(async (action, company, payload) => {
    calls.push({ action, company, payload });
    return { id: payload.request_id || "read" };
  });
  api.armResponseLoss();
  await api.crmRequest("crm_list", "synthetic", { resource: "invoices" });
  const payload = { request_id: "retry-1", amount_minor: 125 };
  await assert.rejects(
    api.crmRequest("crm_record_payment", "synthetic", payload),
    /Injected response loss/,
  );
  assert.equal(
    (await api.crmRequest("crm_record_payment", "synthetic", payload)).id,
    "retry-1",
  );
  assert.equal(calls[1].payload, payload);
  assert.equal(calls[2].payload, payload);
  assert.equal(api.responseLossTrace().length, 2);
});
test("a backend rejection is preserved and cannot become a fake commit receipt", async () => {
  const failure = new Error("Insufficient stock.");
  const api = lossAdapter(async () => {
    throw failure;
  });
  api.armResponseLoss();
  await assert.rejects(
    api.crmRequest("crm_move_stock", "synthetic", { request_id: "retry-1" }),
    (error) => error === failure,
  );
  assert.equal(api.responseLossTrace()[0].outcome, "service rejected");
  assert.equal(api.responseLossTrace()[0].receipt, undefined);
});
test("only one overlapping save loses confirmation and trace omits submitted details", async () => {
  const api = lossAdapter(async (_action, _company, payload) => ({
    id: payload.request_id,
  }));
  api.armResponseLoss();
  const results = await Promise.allSettled(
    ["retry-1", "retry-2"].map((request_id) =>
      api.crmRequest("crm_create_account", "synthetic", {
        request_id,
        email: "private@example.test",
        notes: "private note",
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    JSON.stringify(api.responseLossTrace()).includes("private"),
    false,
  );
});
