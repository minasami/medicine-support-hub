#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { partnerSchema } from "./provision-partner-service.mjs";
import { crmSchema } from "../functions/partner-service/src/crm-schema.js";

export const requiredSchema = [...partnerSchema, ...crmSchema];
const requiredScopes = ["documents.read", "documents.write", "teams.read"];

// Metadata only. This check cannot certify document ACLs, role assignments or transaction behavior.
export function inspectReadiness({ collections = [], functions = [] }) {
  const checks = requiredSchema.map((expected) => {
    const row = collections.find((c) => c.$id === expected.id);
    const issues = [];
    if (!row) issues.push("Collection is missing.");
    else {
      if (row.enabled !== true) issues.push("Collection is disabled.");
      if (
        row.documentSecurity !== true ||
        !Array.isArray(row.$permissions) ||
        row.$permissions.length
      )
        issues.push(
          "Collection must use document security with empty collection permissions.",
        );
      for (const [key, size, required] of expected.fields) {
        const field = row.attributes?.find((a) => a.key === key);
        const type = typeof size === "string" ? size : "string";
        if (
          !field ||
          field.status !== "available" ||
          field.type !== type ||
          field.required !== required ||
          field.array === true ||
          (type === "string" && !(field.size >= size)) ||
          (type === "integer" &&
            ((field.min != null && field.min > -1000000000) ||
              (field.max != null && field.max < 1000000000)))
        )
          issues.push(
            `Attribute is missing, incompatible or unavailable: ${key}.`,
          );
      }
      for (const field of row.attributes || []) {
        if (
          field.required &&
          !expected.fields.some(([key]) => key === field.key)
        )
          issues.push(`Unexpected required attribute: ${field.key}.`);
      }
      for (const [key, attributes] of expected.indexes) {
        const index = row.indexes?.find((i) => i.key === key);
        if (
          !index ||
          index.status !== "available" ||
          index.type !== "key" ||
          JSON.stringify(index.attributes) !== JSON.stringify(attributes)
        )
          issues.push(`Index is missing, incompatible or unavailable: ${key}.`);
      }
    }
    return { resource: expected.id, passed: issues.length === 0, issues };
  });
  const fn = functions.find((f) => f.$id === "partner-service");
  const issues = [];
  if (!fn) issues.push("Partner service function is missing.");
  else {
    if (fn.enabled !== true)
      issues.push("Partner service function is disabled.");
    if (!(fn.deploymentId || fn.deployment))
      issues.push("Partner service has no active deployment.");
    for (const scope of requiredScopes)
      if (!fn.scopes?.includes(scope))
        issues.push(`Function scope is missing: ${scope}.`);
  }
  checks.push({
    resource: "partner-service",
    passed: issues.length === 0,
    issues,
  });
  return {
    mode: "read-only",
    configurationPassed: checks.every((c) => c.passed),
    checks,
    manualChecks: [
      "Confirm the deployment contains the reviewed CRM code and flags are enabled only in staging.",
      "Verify confirmed CRM roles and isolation using two synthetic companies, including revoked membership.",
      "Verify empty document ACLs and concurrent transactions on the actual Appwrite version.",
      "Verify desktop/mobile forms and uncertain-save retries before production activation.",
    ],
  };
}

export async function collectMetadata(
  get,
  databaseId = "medicine_support_hub",
) {
  const collections = [];
  for (const { id } of requiredSchema) {
    try {
      collections.push(
        await get(
          `/databases/${encodeURIComponent(databaseId)}/collections/${id}`,
        ),
      );
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  const functions = [];
  try {
    functions.push(await get("/functions/partner-service"));
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  return { collections, functions };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  let snapshot;
  if (argv[0] === "--snapshot" && argv.length === 2)
    snapshot = JSON.parse(await readFile(argv[1], "utf8"));
  else {
    if (argv.length)
      throw new Error(
        "Usage: check-company-crm-readiness.mjs [--snapshot metadata.json]",
      );
    const endpoint = String(env.APPWRITE_ENDPOINT || "").replace(/\/$/, "");
    if (!endpoint || !env.APPWRITE_PROJECT_ID || !env.APPWRITE_API_KEY)
      throw new Error(
        "Set explicit APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and a read-only APPWRITE_API_KEY, or use --snapshot.",
      );
    const url = new URL(endpoint);
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
    )
      throw new Error("Use HTTPS for remote Appwrite metadata checks.");
    snapshot = await collectMetadata(async (path) => {
      const res = await fetch(endpoint + path, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          "X-Appwrite-Project": env.APPWRITE_PROJECT_ID,
          "X-Appwrite-Key": env.APPWRITE_API_KEY,
        },
      });
      if (!res.ok)
        throw Object.assign(
          new Error(`Metadata request failed (${res.status}).`),
          { status: res.status },
        );
      return res.json();
    }, env.APPWRITE_DATABASE_ID || "medicine_support_hub");
  }
  const report = inspectReadiness(snapshot);
  console.log(JSON.stringify(report, null, 2));
  return report.configurationPassed ? 0 : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    process.exitCode = await main();
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
