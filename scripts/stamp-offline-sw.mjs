#!/usr/bin/env node
/**
 * Stamp the service worker with what the offline emergency page needs, and prove it lines up with
 * the build it ships in.
 *
 * The service worker cannot import TypeScript, and the list of governorate pages only exists in
 * `apps/web/src/lib/emergency/governorate-pages.ts`. So it is written here, after `vite build` and
 * after `prerender-emergency.mjs`, into three placeholders in `dist/public/sw.js`:
 *
 *  - EMERGENCY_ROUTES — the hub plus one path per governorate, so the first visit to the site
 *    stores every emergency page on the device;
 *  - PRECACHE_ASSETS — the JavaScript and CSS the emergency screen needs to boot with no network,
 *    resolved from the Vite manifest: the entry's static imports plus the two emergency route
 *    chunks and theirs. Without these the stored HTML would render but React could not mount;
 *  - CACHE_VERSION — a hash of those assets, the routes and the date the directory was checked.
 *    Every deploy that changes any of them installs a new cache and drops the old one, so a stored
 *    governorate page can never outlive the numbers it was built with.
 *
 * It also fails the build when the offline fallback page (`public/offline.html`) and the directory
 * disagree about the ambulance number or the date it was checked — the one page a first-time
 * offline visitor sees must not be the page that drifts.
 *
 *   node --experimental-strip-types scripts/stamp-offline-sw.mjs [distDir]
 */
import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EMERGENCY_HUB_PATH,
  governorateLinks,
} from "../apps/web/src/lib/emergency/governorate-pages.ts";
import { DIRECTORY_CHECKED_ON, HOTLINES, hostOf } from "../apps/web/src/lib/emergency/directory.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(HERE, "..");
const DIST = path.resolve(process.argv[2] || path.join(REPOSITORY_ROOT, "apps", "web", "dist", "public"));

/** Modules whose chunks must be on the device for the emergency screen to render offline. */
export const EMERGENCY_ROUTE_MODULES = ["pages/emergency-care.tsx", "pages/emergency-governorate.tsx"];

/** The hub and every governorate page, in the canonical form the site serves. */
export function emergencyRoutes() {
  return [EMERGENCY_HUB_PATH, ...governorateLinks().map((governorate) => governorate.path)];
}

/** /poisoning renders the same screen and is bookmarked by people; it is cached with the rest. */
export const EMERGENCY_ALIAS_ROUTES = ["/poisoning"];

/** Every route the worker stores for the emergency screen. */
export function cachedEmergencyRoutes() {
  return [...emergencyRoutes(), ...EMERGENCY_ALIAS_ROUTES];
}

/** Routes that must also have a prerendered document on disk (the alias has one of its own). */
export function prerenderedRoutes() {
  return cachedEmergencyRoutes();
}

function manifestKeyFor(manifest, suffix) {
  return Object.keys(manifest).find((key) => key.replaceAll("\\", "/").endsWith(suffix)) || null;
}

/** Every file a chunk needs, following its static imports (not its lazy ones). */
function walkChunk(manifest, key, files, seen = new Set()) {
  if (!key || seen.has(key)) return files;
  seen.add(key);
  const chunk = manifest[key];
  if (!chunk) return files;
  if (chunk.file) files.add(chunk.file);
  for (const css of chunk.css || []) files.add(css);
  for (const asset of chunk.assets || []) files.add(asset);
  for (const imported of chunk.imports || []) walkChunk(manifest, imported, files, seen);
  return files;
}

/**
 * The asset URLs to precache: the entry's static graph, plus the emergency route chunks and theirs.
 * Lazy chunks belonging to other screens are deliberately left out — they are cached when visited.
 */
export function collectPrecacheAssets(manifest) {
  const entryKey = manifestKeyFor(manifest, "index.html") || "index.html";
  if (!manifest[entryKey]) throw new Error("Vite manifest has no index.html entry.");
  const files = walkChunk(manifest, entryKey, new Set());

  const routeKeys = EMERGENCY_ROUTE_MODULES.map((suffix) => manifestKeyFor(manifest, suffix));
  const missing = EMERGENCY_ROUTE_MODULES.filter((_, index) => !routeKeys[index]);
  if (missing.length) {
    throw new Error(
      `The build has no chunk for ${missing.join(", ")}. The emergency screen would not open offline.`,
    );
  }
  for (const key of routeKeys) walkChunk(manifest, key, files);

  return [...files].map((file) => `/${String(file).replace(/^\.?\//, "")}`).sort();
}

/** A cache name that changes whenever a stored page could be out of date. */
export function cacheVersionFor({ assets, routes, checkedOn }) {
  const digest = createHash("sha256")
    .update(JSON.stringify({ assets, routes, checkedOn }))
    .digest("hex")
    .slice(0, 10);
  return `msh-pwa-v4-${digest}`;
}

/** Replace the three placeholders in the worker source. */
export function stampWorkerSource(source, { version, assets, routes }) {
  const replace = (text, name, value) => {
    const marker = new RegExp(`const ${name} = [^;]*; // stamped at build: MSH_${name}`);
    if (!marker.test(text)) throw new Error(`sw.js has no ${name} placeholder to stamp.`);
    return text.replace(marker, () => `const ${name} = ${JSON.stringify(value)}; // stamped at build: MSH_${name}`);
  };
  let stamped = replace(source, "CACHE_VERSION", version);
  stamped = replace(stamped, "PRECACHE_ASSETS", assets);
  return replace(stamped, "EMERGENCY_ROUTES", routes);
}

async function main() {
  const manifestPath = path.join(DIST, ".vite", "manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read the Vite manifest at ${manifestPath}. Run this after "vite build". (${error.message})`);
  }

  const routes = cachedEmergencyRoutes();
  const assets = collectPrecacheAssets(manifest);
  if (!assets.length) throw new Error("No assets resolved from the manifest; the worker would ship empty.");

  // Every emergency page must exist as prerendered HTML, or the offline copy would be the app
  // shell with no numbers in it.
  for (const route of prerenderedRoutes()) {
    const file = path.join(DIST, ...route.split("/").filter(Boolean), "index.html");
    const exists = await stat(file).then(() => true, () => false);
    if (!exists) throw new Error(`Missing prerendered page for ${route} (${path.relative(REPOSITORY_ROOT, file)}).`);
  }

  // The offline fallback is what a first-time offline visitor sees. It carries the ambulance
  // number; keep it in step with the directory rather than trusting whoever edited it last.
  const offlineHtml = await readFile(path.join(DIST, "offline.html"), "utf8");
  const ambulance = HOTLINES.find((entry) => entry.id === "ambulance-123");
  if (!ambulance) throw new Error("The directory has no ambulance hotline; offline.html cannot be checked.");
  const expected = [ambulance.display || ambulance.dial, DIRECTORY_CHECKED_ON, hostOf(ambulance.evidenceUrl || "")];
  for (const value of expected) {
    if (!value) throw new Error("The ambulance entry is missing a number, a checked date or a source URL.");
    if (!offlineHtml.includes(value)) {
      throw new Error(`offline.html does not match the directory: it must carry "${value}" (from directory.ts).`);
    }
  }

  const workerPath = path.join(DIST, "sw.js");
  const source = await readFile(workerPath, "utf8");
  const version = cacheVersionFor({ assets, routes, checkedOn: DIRECTORY_CHECKED_ON });
  await writeFile(workerPath, stampWorkerSource(source, { version, assets, routes }), "utf8");

  console.log(
    `Stamped ${path.relative(REPOSITORY_ROOT, workerPath)}: cache ${version}, ${routes.length} emergency page(s), ${assets.length} precached asset(s).`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
