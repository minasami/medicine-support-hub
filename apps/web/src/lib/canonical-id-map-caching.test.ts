import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function read(rel: string): string {
  return readFileSync(path.join(root, rel), "utf8");
}

// The map is ~5.2 MB decoded / ~1.48 MB brotli and used to be fetched with `cache: "no-cache"`
// on every catalogue page, which is what made it the single largest line on the Amplify bill.
// These guards keep the version-stamped, content-addressed fetch in place: the client must ask
// for the stamp first, fetch the hashed copy, and fall back to the plain file when the stamp
// cannot be read — never to a cached guess.
test("the loader asks for the version stamp before the map and fetches the content-addressed copy", () => {
  const src = read("apps/web/src/lib/canonical-id-map.ts");
  assert.match(src, /const VERSION_URL = "\/data\/canonical-id-map-version\.json"/);
  assert.match(src, /const HASHED_URL = \(version: string\) => `\/data\/canonical-id-map\/\$\{version\}\.json`/);
  const loadMap = src.slice(src.indexOf("async function loadMap"));
  assert.ok(loadMap.indexOf("fetchVersionStamp()") < loadMap.indexOf("HASHED_URL(stamp.version)"),
    "the stamp must be fetched before the hashed file");
});

test("a failed version check falls back to fetching the full file, not to a stale copy", () => {
  const src = read("apps/web/src/lib/canonical-id-map.ts");
  const loadMap = src.slice(src.indexOf("async function loadMap"), src.indexOf("export async function loadCanonicalIdMap"));
  assert.match(loadMap, /const full = await fetchMapFile\(FULL_URL, "no-cache"\)/);
  assert.match(src, /const FULL_URL = "\/data\/static-to-live-id-map\.json"/);
});

test("the plain map is never fetched with a long-lived cache", () => {
  const src = read("apps/web/src/lib/canonical-id-map.ts");
  assert.doesNotMatch(src, /FULL_URL, "force-cache"/);
  assert.doesNotMatch(src, /static-to-live-id-map\.json",\s*\{\s*cache: "force-cache"/);
});

test("build and dev stamp the map before they serve it", () => {
  const pkg = JSON.parse(read("apps/web/package.json")) as { scripts: Record<string, string> };
  assert.match(pkg.scripts.build, /^node \.\.\/\.\.\/scripts\/stamp-canonical-id-map\.mjs && vite build/);
  assert.match(pkg.scripts.dev, /^node \.\.\/\.\.\/scripts\/stamp-canonical-id-map\.mjs && vite /);
});

test("the stamp names a copy whose bytes hash to the version it reports", () => {
  execFileSync(process.execPath, [path.join(root, "scripts/stamp-canonical-id-map.mjs")], { stdio: "pipe" });
  const mapPath = path.join(root, "apps/web/public/data/static-to-live-id-map.json");
  const stampPath = path.join(root, "apps/web/public/data/canonical-id-map-version.json");
  const bytes = readFileSync(mapPath);
  const stamp = JSON.parse(readFileSync(stampPath, "utf8")) as { version: string; bytes: number };
  const expected = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  assert.equal(stamp.version, expected);
  assert.equal(stamp.bytes, bytes.length);
  const copy = path.join(root, "apps/web/public/data/canonical-id-map", `${stamp.version}.json`);
  assert.ok(existsSync(copy), "the content-addressed copy must exist");
  assert.equal(createHash("sha256").update(readFileSync(copy)).digest("hex").slice(0, 16), stamp.version);
});
