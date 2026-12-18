import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { PRIMARY_PUBLIC_ORIGIN, resolvePublicOrigin } from "../seo-site-origin.mjs";

const root = process.cwd();
const publicDir = path.join(root, "apps/web/public");
const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);

test("the generated origin is medshub.tech unless the build says otherwise", () => {
  assert.equal(PRIMARY_PUBLIC_ORIGIN, "https://medshub.tech");
  assert.equal(resolvePublicOrigin(undefined), "https://medshub.tech");
  assert.equal(resolvePublicOrigin(""), "https://medshub.tech");
  assert.equal(resolvePublicOrigin("  "), "https://medshub.tech");
  assert.equal(resolvePublicOrigin("https://medshub.tech"), "https://medshub.tech");
  assert.equal(resolvePublicOrigin("https://medshub.tech/"), "https://medshub.tech");
  assert.equal(resolvePublicOrigin("https://www.medshub.tech"), "https://www.medshub.tech");
  assert.throws(() => resolvePublicOrigin("http://medshub.tech"));
  assert.throws(() => resolvePublicOrigin("https://user:pw@medshub.tech"));
  assert.throws(() => resolvePublicOrigin("https://medshub.tech/?x=1"));
});

test("the committed sitemap index and every child sitemap name medshub.tech", () => {
  const indexLocs = locs(readFileSync(path.join(publicDir, "sitemap.xml"), "utf8"));
  assert.ok(indexLocs.length > 0, "sitemap index has no <loc>");
  const files = readdirSync(path.join(publicDir, "sitemaps")).filter((f) => f.endsWith(".xml"));
  assert.ok(files.length > 0, "no child sitemaps committed");
  const all = [...indexLocs];
  for (const file of files) {
    const child = locs(readFileSync(path.join(publicDir, "sitemaps", file), "utf8"));
    assert.ok(child.length > 0, `${file} has no <loc>`);
    all.push(...child);
  }
  const wrong = all.filter((loc) => new URL(loc).origin !== "https://medshub.tech");
  assert.deepEqual(wrong, [], `sitemap URLs not on medshub.tech: ${wrong.slice(0, 5).join(", ")}`);
});

test("robots.txt advertises the medshub.tech sitemap", () => {
  const robots = readFileSync(path.join(publicDir, "robots.txt"), "utf8");
  const urls = [...robots.matchAll(/^\s*Sitemap:\s*(\S+)\s*$/gim)].map((m) => m[1]);
  assert.deepEqual(urls, ["https://medshub.tech/sitemap.xml"]);
});
