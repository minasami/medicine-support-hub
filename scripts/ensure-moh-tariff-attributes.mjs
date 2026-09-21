#!/usr/bin/env node
// Node >=20.12. Defaults to read-only; --write creates missing attributes.
import { request } from "./lib/tariff-appwrite.mjs";

const attributes = [
  { key: "official_tariff_egp", type: "double", route: "float" },
  { key: "price_source", type: "string", size: 64 },
  { key: "tariff_updated_at", type: "string", size: 64 },
  { key: "tariff_list_version", type: "string", size: 128 },
];
const write = process.argv.includes("--write");
if (write && process.argv.includes("--dry-run")) throw new Error("Choose --write or --dry-run");

async function main() {
  for (const attribute of attributes) {
    const route = `/attributes/${attribute.key}`;
    let existing;
    try {
      existing = await request(route);
    } catch (error) {
      if (error.status !== 404) throw error;
      if (!write) {
        console.log(`missing ${attribute.key} (${attribute.type})`);
        continue;
      }
      const { type, route: createRoute, ...spec } = attribute;
      try {
        await request(`/attributes/${createRoute || type}`, "POST", { ...spec, required: false, array: false });
      } catch (error) {
        if (error.status !== 409) throw error;
      }
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      existing = await request(route);
      const datetime = attribute.key === "tariff_updated_at" && existing.type === "datetime";
      if ((!datetime && existing.type !== attribute.type) || existing.array || existing.required ||
          (!datetime && attribute.size && existing.size < attribute.size)) {
        throw new Error(`Incompatible attribute ${attribute.key}; inspect schema manually`);
      }
      if (existing.status === "available") break;
      if (!write || ["failed", "stuck", "deleting"].includes(existing.status) || attempt === 29) {
        throw new Error(`${attribute.key} status=${existing.status}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    console.log(`available ${attribute.key}`);
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
