#!/usr/bin/env node
// AWS Amplify only: replace each offline-catalog snapshot part in the build output with brotli (q11) bytes.
// Amplify then serves them with `Content-Encoding: br` (see infra/aws-phase1/amplify-custom-headers.yml),
// and CloudFront passes them through instead of recompressing them at a lower quality.
// The browser decodes them transparently, so the manifest, signatures and per-part sha256 stay unchanged.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const dir = process.argv[2] || 'apps/web/dist/public/data/catalog';
const files = fs.readdirSync(dir).filter((f) => /^snapshot-.*\.json$/.test(f));
let raw = 0, out = 0;
for (const f of files) {
  const p = path.join(dir, f); const d = fs.readFileSync(p);
  if (d[0] !== 0x7b && d[0] !== 0x5b) throw new Error(`${f}: not JSON (already compressed?)`);
  const c = zlib.brotliCompressSync(d, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: d.length } });
  if (!zlib.brotliDecompressSync(c).equals(d)) throw new Error(`${f}: round-trip mismatch`);
  fs.writeFileSync(p, c); raw += d.length; out += c.length;
  console.log(`${f}: ${d.length} -> ${c.length}`);
}
console.log(`${files.length} parts: ${raw} -> ${out} bytes`);
