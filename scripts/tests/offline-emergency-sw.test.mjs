/**
 * The stamped service worker.
 *
 * The worker is a plain file in `public/`, so the list of governorate pages and the build's asset
 * names are written into it after `vite build`. These tests hold the two things that would break
 * silently: a placeholder left unstamped (the worker then ships with no emergency pages and no
 * assets), and a cache name that does not change when the pages or the checked date do.
 *
 * Run: node --experimental-strip-types --test scripts/tests/offline-emergency-sw.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  EMERGENCY_ROUTE_MODULES,
  cacheVersionFor,
  cachedEmergencyRoutes,
  collectPrecacheAssets,
  prerenderedRoutes,
  stampWorkerSource,
} from "../stamp-offline-sw.mjs";
import { GOVERNORATES } from "../../apps/web/src/lib/emergency/governorates.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SOURCE = readFileSync(path.join(HERE, "..", "..", "apps", "web", "public", "sw.js"), "utf8");

test("every governorate has a page in the cache list, and the hub comes first", () => {
  const routes = cachedEmergencyRoutes();
  assert.equal(routes[0], "/emergency");
  for (const governorate of GOVERNORATES) {
    assert.ok(routes.includes(`/emergency/${governorate.id}/`), `${governorate.id} is not cached`);
  }
  assert.equal(new Set(routes).size, routes.length, "a route is listed twice");
});

test("only pages that are prerendered are required to exist on disk", () => {
  const prerendered = prerenderedRoutes();
  assert.ok(prerendered.includes("/emergency"));
  assert.ok(!prerendered.includes("/poisoning"), "/poisoning is served by the SPA rule, not a file");
  assert.equal(prerendered.length, GOVERNORATES.length + 1);
});

test("stamping fills all three placeholders and the result is valid worker code", () => {
  const routes = cachedEmergencyRoutes();
  const assets = ["/assets/index-abc.js", "/assets/emergency-def.js"];
  const stamped = stampWorkerSource(WORKER_SOURCE, { version: "msh-pwa-v4-test", assets, routes });

  assert.ok(stamped.includes('const CACHE_VERSION = "msh-pwa-v4-test"'), "cache version not stamped");
  assert.ok(stamped.includes("/emergency/aswan/"), "routes not stamped");
  assert.ok(stamped.includes("/assets/emergency-def.js"), "assets not stamped");
  assert.ok(!stamped.includes("msh-pwa-v4-dev"), "the development cache name survived stamping");
  assert.ok(!stamped.includes("const PRECACHE_ASSETS = []"), "the empty asset list survived stamping");

  // Compiles as a service worker would: no syntax error, and the stamped constants are readable.
  const context = { self: {}, caches: {}, Response, Request, Headers, URL, fetch: () => {} };
  context.self.location = { hostname: "medshub.tech" };
  context.self.addEventListener = () => {};
  vm.createContext(context);
  vm.runInContext(stamped, context);
});

test("a build without the emergency chunk fails instead of shipping a cache that cannot boot", () => {
  const manifest = {
    "index.html": { file: "assets/index-abc.js", isEntry: true, imports: ["_shared-x.js"], css: ["assets/index-abc.css"] },
    "_shared-x.js": { file: "assets/shared-abc.js" },
  };
  assert.throws(() => collectPrecacheAssets(manifest), /emergency-care\.tsx/);
});

test("the precache list follows the entry and the emergency chunks, not the whole app", () => {
  const manifest = {
    "index.html": { file: "assets/index-abc.js", isEntry: true, imports: ["_shared-x.js"], css: ["assets/index-abc.css"] },
    "_shared-x.js": { file: "assets/shared-abc.js" },
    [EMERGENCY_ROUTE_MODULES[0]]: { file: "assets/emergency-care-1.js", isDynamicEntry: true, imports: ["_shared-x.js"] },
    [EMERGENCY_ROUTE_MODULES[1]]: { file: "assets/emergency-gov-2.js", isDynamicEntry: true, imports: ["_shared-y.js"] },
    "_shared-y.js": { file: "assets/shared-def.js" },
    "src/pages/medicines-encyclopedia.tsx": { file: "assets/medicines-999.js", isDynamicEntry: true },
  };
  const assets = collectPrecacheAssets(manifest);
  assert.deepEqual(assets, [
    "/assets/emergency-care-1.js",
    "/assets/emergency-gov-2.js",
    "/assets/index-abc.css",
    "/assets/index-abc.js",
    "/assets/shared-abc.js",
    "/assets/shared-def.js",
  ]);
  assert.ok(!assets.includes("/assets/medicines-999.js"), "a lazy screen nobody asked for was precached");
});

test("the cache name changes when the pages, the assets or the checked date change", () => {
  const base = { assets: ["/a.js"], routes: ["/emergency"], checkedOn: "2026-12-26" };
  const version = cacheVersionFor(base);
  assert.match(version, /^msh-pwa-v4-[0-9a-f]{10}$/);
  assert.notEqual(cacheVersionFor({ ...base, assets: ["/a.js", "/b.js"] }), version);
  assert.notEqual(cacheVersionFor({ ...base, routes: ["/emergency", "/emergency/aswan/"] }), version);
  assert.notEqual(cacheVersionFor({ ...base, checkedOn: "2026-12-27" }), version);
  assert.equal(cacheVersionFor({ ...base, assets: ["/a.js"], routes: ["/emergency"] }), version);
});

test("the worker never serves a private page from the cache", () => {
  assert.match(WORKER_SOURCE, /isPrivatePath\(url\.pathname\)/);
  assert.match(WORKER_SOURCE, /\/account/);
  assert.match(WORKER_SOURCE, /\/api\//);
});

test("the worker deletes every other cache on activate", () => {
  assert.match(WORKER_SOURCE, /keys\s*\.filter\(\(key\) => key !== CACHE_VERSION\)/);
});
