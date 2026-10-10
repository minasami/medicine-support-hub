import assert from "node:assert/strict";
import { test } from "node:test";
import {
  inspectReadiness,
  collectMetadata,
  requiredSchema,
  main,
} from "../check-company-crm-readiness.mjs";

function configured() {
  return {
    collections: requiredSchema.map((c) => ({
      $id: c.id,
      enabled: true,
      documentSecurity: true,
      $permissions: [],
      attributes: c.fields.map(([key, size, required]) => ({
        key,
        required,
        array: false,
        status: "available",
        type: typeof size === "string" ? size : "string",
        ...(typeof size === "number"
          ? { size }
          : size === "integer"
            ? { min: -1000000000, max: 1000000000 }
            : {}),
      })),
      indexes: c.indexes.map(([key, attributes]) => ({
        key,
        attributes: [...attributes],
        type: "key",
        status: "available",
      })),
    })),
    functions: [
      {
        $id: "partner-service",
        enabled: true,
        deploymentId: "reviewed-deployment",
        scopes: ["documents.read", "documents.write", "teams.read"],
      },
    ],
  };
}
test("configuration passing still requires real transaction, role and UI checks", () => {
  const r = inspectReadiness(configured());
  assert.equal(r.configurationPassed, true);
  assert.equal(r.mode, "read-only");
  assert.equal(r.manualChecks.length, 4);
});
test("an empty project reports every missing prerequisite", () => {
  const r = inspectReadiness({});
  assert.equal(r.configurationPassed, false);
  assert.equal(r.checks.length, requiredSchema.length + 1);
  assert.ok(r.checks.every((c) => !c.passed));
});
test("broad or unknown ACLs, disabled collections and missing document security fail", () => {
  for (const patch of [
    { $permissions: ['read("any")'] },
    { $permissions: undefined },
    { enabled: false },
    { documentSecurity: false },
  ]) {
    const data = configured();
    Object.assign(data.collections[0], patch);
    assert.equal(inspectReadiness(data).configurationPassed, false);
  }
});
test("incompatible, unfinished and unexpected required attributes block activation", () => {
  for (const patch of [
    { status: "processing" },
    { type: "integer" },
    { required: false },
    { array: true },
    { size: 1 },
  ]) {
    const data = configured();
    Object.assign(data.collections[0].attributes[0], patch);
    assert.equal(inspectReadiness(data).configurationPassed, false);
  }
  const data = configured();
  data.collections[0].attributes.push({
    key: "legacy_required",
    required: true,
  });
  assert.equal(inspectReadiness(data).configurationPassed, false);
});
test("narrow integer bounds and mismatched indexes are rejected", () => {
  const data = configured();
  data.collections
    .find((c) => c.$id === "crm_products")
    .attributes.find((a) => a.key === "stock_units").max = 10;
  assert.equal(inspectReadiness(data).configurationPassed, false);
  const next = configured();
  next.collections[0].indexes[0].attributes.reverse();
  assert.equal(inspectReadiness(next).configurationPassed, false);
});
test("disabled, undeployed or underscoped functions fail configuration checks", () => {
  for (const patch of [
    { enabled: false },
    { deploymentId: "" },
    { scopes: ["documents.read"] },
  ]) {
    const data = configured();
    Object.assign(data.functions[0], patch);
    assert.equal(inspectReadiness(data).configurationPassed, false);
  }
});
test("metadata collector only reads named schemas and function, and handles missing resources", async () => {
  const paths = [];
  const snapshot = await collectMetadata(async (path) => {
    paths.push(path);
    throw Object.assign(new Error("missing"), { status: 404 });
  }, "test/db");
  assert.deepEqual(snapshot, { collections: [], functions: [] });
  assert.equal(paths.length, requiredSchema.length + 1);
  assert.ok(
    paths.every(
      (p) =>
        p.startsWith("/databases/test%2Fdb/collections/") ||
        p === "/functions/partner-service",
    ),
  );
  assert.ok(paths.every((p) => !p.includes("documents")));
});
test("authorization and network failures cannot masquerade as missing schemas", async () => {
  await assert.rejects(
    collectMetadata(async () => {
      throw Object.assign(new Error("unauthorized"), { status: 401 });
    }),
    /unauthorized/,
  );
  await assert.rejects(main([], {}), /Set explicit/);
  await assert.rejects(main(["--apply"], {}), /Usage/);
  await assert.rejects(
    main([], {
      APPWRITE_ENDPOINT: "http://remote.example/v1",
      APPWRITE_PROJECT_ID: "p",
      APPWRITE_API_KEY: "never-sent",
    }),
    /HTTPS/,
  );
});
