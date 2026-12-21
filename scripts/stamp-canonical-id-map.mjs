#!/usr/bin/env node
/**
 * Content-addresses the canonical ID map.
 *
 * The map (apps/web/public/data/static-to-live-id-map.json) is ~5.2 MB decoded and ~1.48 MB
 * brotli. It is not content-hashed, so it could only be fetched with `cache: "no-cache"`: the
 * browser revalidated it on every catalogue page and a visitor without a warm cache downloaded
 * the whole thing again. Serving it from a long-lived cache would risk a stale id pointing a
 * visitor at the wrong product.
 *
 * This step writes, next to the source map:
 *   data/canonical-id-map/<hash>.json     the same bytes under a name derived from their sha256
 *   data/canonical-id-map-version.json    {"version":"<hash>","bytes":n,"generated_at":"..."}
 *
 * The client (apps/web/src/lib/canonical-id-map.ts) fetches the tiny version stamp first and
 * then the content-addressed copy. Because the name is the hash of the bytes, that copy can be
 * cached for as long as the browser likes: a changed map is a different file, so a stale id map
 * can never be served. If the stamp cannot be read, the client fetches the plain file instead.
 *
 * Runs as the first step of `apps/web`'s build and dev scripts. It is idempotent and prints one
 * line. A missing map is not fatal (the site falls back to the plain file); an unparsable map is.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, "apps/web/public/data");
const sourcePath = path.join(dataDir, "static-to-live-id-map.json");
const hashedDir = path.join(dataDir, "canonical-id-map");
const stampPath = path.join(dataDir, "canonical-id-map-version.json");
const HASH_CHARS = 16;

let bytes;
try {
  bytes = await readFile(sourcePath);
} catch {
  console.warn(`stamp-canonical-id-map: ${path.relative(root, sourcePath)} is missing; the site will fetch it directly`);
  process.exit(0);
}

let parsed;
try {
  parsed = JSON.parse(bytes.toString("utf8"));
} catch {
  console.error("stamp-canonical-id-map: the map is not valid JSON; refusing to stamp it");
  process.exit(1);
}
if (!parsed || typeof parsed.static_to_live !== "object" || parsed.static_to_live === null ||
    typeof parsed.name_to_live !== "object" || parsed.name_to_live === null) {
  console.error("stamp-canonical-id-map: the map has no static_to_live/name_to_live; refusing to stamp it");
  process.exit(1);
}

const version = createHash("sha256").update(bytes).digest("hex").slice(0, HASH_CHARS);
await mkdir(hashedDir, { recursive: true });
await writeFile(path.join(hashedDir, `${version}.json`), bytes);
for (const name of await readdir(hashedDir)) {
  if (name !== `${version}.json` && /^[a-f0-9]{8,64}\.json$/.test(name)) {
    await unlink(path.join(hashedDir, name)).catch(() => {});
  }
}

const stamp = {
  version,
  bytes: bytes.length,
  generated_at: typeof parsed.generated_at === "string" ? parsed.generated_at : null,
};
await writeFile(stampPath, `${JSON.stringify(stamp)}\n`);
console.log(`stamp-canonical-id-map: ${version} (${bytes.length} bytes)`);
