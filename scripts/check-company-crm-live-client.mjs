import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

// Executes the real frontend request functions with the real Web SDK.
// Only the SDK configuration is replaced with an explicit synthetic staging session.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webRequire = createRequire(resolve(root, "apps/web/package.json"));
const sdk = webRequire("appwrite");
function loadClient(config) {
  if (
    config.projectId !== "6acaa7f2000198cca9e7" ||
    config.endpoint !== "https://fra.cloud.appwrite.io/v1"
  )
    throw new Error(
      "This live test is restricted to the isolated MSH staging project.",
    );
  const client = new sdk.Client()
    .setEndpoint(config.endpoint)
    .setProject(config.projectId)
    .setSession(config.session);
  const appwrite = {
    account: new sdk.Account(client),
    functions: new sdk.Functions(client),
  };
  const load = (path, imports) => {
    const source = readFileSync(resolve(root, path), "utf8")
      .replaceAll("import.meta.env.VITE_COMPANY_CRM_ENABLED", '"true"')
      .replaceAll("import.meta.env.VITE_PARTNER_SERVICE_ENABLED", '"true"');
    const module = { exports: {} };
    const code = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText;
    vm.runInNewContext(code, {
      module,
      exports: module.exports,
      require: (name) => {
        if (!(name in imports)) throw new Error("Unexpected frontend import");
        return imports[name];
      },
      Map,
      URLSearchParams,
      JSON,
      Number,
      Error,
      Date,
      Promise,
    });
    return module.exports;
  };
  const partner = load("apps/web/src/lib/partner-service.ts", {
    appwrite: sdk,
    "@/lib/appwrite": appwrite,
  });
  return {
    account: appwrite.account,
    api: load("apps/web/src/lib/company-crm.ts", {
      "./partner-service": partner,
    }),
  };
}
const reader = createInterface({ input: process.stdin, terminal: false });
let activeCheck = "initial identity and JWT";
try {
  const line = await new Promise((resolve, reject) => {
    reader.once("line", resolve);
    reader.once("close", () => reject(new Error("Configuration missing")));
  });
  reader.close();
  const config = JSON.parse(line);
  const { account, api } = loadClient(config);
  assert.equal((await account.get()).$id, config.expectedUserId);
  assert.ok((await account.createJWT()).jwt);
  const company = config.companyId;
  const reports = [];
  const check = async (name, fn) => {
    activeCheck = name;
    await fn();
    reports.push({ name, passed: true });
  };
  if (config.mode === "execution-denied") {
    await check("empty execution ACL blocks the frontend client", async () => {
      await assert.rejects(api.crmRequest("crm_capabilities", company), (e) =>
        [401, 403].includes(e.code),
      );
    });
  } else {
    await check("verified identity and capabilities", async () => {
      const c = await api.crmRequest("crm_capabilities", company);
      assert.equal(c.user_id, config.expectedUserId);
      assert.ok(c.resources.includes("accounts"));
    });
    await check("own-company account list", async () => {
      const page = await api.crmRequest("crm_list", company, {
        resource: "accounts",
      });
      assert.ok(Array.isArray(page.records));
      assert.ok(page.records.some((r) => r.id === "stage_account_a"));
    });
    await check("foreign company is rejected", async () => {
      await assert.rejects(
        api.crmRequest("crm_list", "crm_test_company_b", {
          resource: "accounts",
        }),
        (e) => e.message === "Confirmed company membership is required.",
      );
    });
    if (config.mode === "manager-write") {
      const request_id = "client_" + Date.now();
      await check("confirmed synthetic account receipt", async () => {
        const receipt = await api.crmRequest("crm_create_account", company, {
          name: "Synthetic live Web SDK account",
          account_type: "pharmacy",
          request_id,
        });
        assert.ok(receipt.id);
      });
      await check("saved account appears in next list", async () => {
        const page = await api.crmRequest("crm_list", company, {
          resource: "accounts",
        });
        assert.ok(page.records.some((r) => r.id === request_id));
      });
      await check(
        "unchanged retry does not create another account",
        async () => {
          await assert.rejects(
            api.crmRequest("crm_create_account", company, {
              name: "Synthetic live Web SDK account",
              account_type: "pharmacy",
              request_id,
            }),
            (e) =>
              e.message ===
              "The record changed or this request was already saved. Refresh before retrying.",
          );
        },
      );
    }
    if (config.mode === "representative") {
      await check("finance is rejected for representative", async () => {
        await assert.rejects(
          api.crmRequest("crm_list", company, { resource: "payments" }),
          (e) => e.message === "Your company role does not allow this view.",
        );
      });
    }
  }
  assert.equal((await account.get()).$id, config.expectedUserId);
  console.log(
    JSON.stringify(
      {
        passed: true,
        client: "actual frontend wrappers and Appwrite Web SDK",
        reports,
      },
      null,
      2,
    ),
  );
} catch (error) {
  reader.close();
  console.error(
    JSON.stringify({
      failedCheck: activeCheck,
      errorName: error.name,
      code: error.code || null,
      type: error.type || null,
      category: /missing scopes.*documents\.read/.test(error.message)
        ? "server-document-read-scope-missing"
        : /Sign in again/.test(error.message)
          ? "verified-caller-rejected"
          : /unreadable/.test(error.message)
            ? "unreadable-response"
            : /could not complete/.test(error.message)
              ? "service-response-rejected"
              : /not available/.test(error.message)
                ? "feature-gate"
                : "other",
    }),
  );
  console.error(
    "Live client staging check failed. No credentials or execution payloads are logged.",
  );
  process.exitCode = 1;
}
