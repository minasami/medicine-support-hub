#!/usr/bin/env node
// AWS Amplify builds only: write a brotli q11 copy (<part>.br) next to each offline-catalog snapshot part.
// Amplify/CloudFront compress the plain JSON on the fly at a low level (~1.05 MB for a 6.9 MB part, ~0.46 MB at q11).
// Amplify custom headers cannot set Content-Encoding (read-only header), so the app (VITE_CATALOG_BROTLI_PARTS=true)
// fetches the .br copy, decodes it itself and checks the same signed sha256. The plain parts and the manifest are unchanged.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const dir = process.argv[2] || 'apps/web/dist/public/data/catalog';
const files = fs.readdirSync(dir).filter((f) => /^snapshot-.*\.json$/.test(f));
let raw = 0, out = 0;
for (const f of files) {
  const d = fs.readFileSync(path.join(dir, f));
  const c = zlib.brotliCompressSync(d, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24,
    [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: d.length } });
  if (!zlib.brotliDecompressSync(c).equals(d)) throw new Error(`${f}: round-trip mismatch`);
  fs.writeFileSync(path.join(dir, f + '.br'), c); raw += d.length; out += c.length;
  console.log(`${f}: ${d.length} -> ${c.length}`);
}
console.log(`${files.length} parts: ${raw} -> ${out} bytes (brotli q11)`);
