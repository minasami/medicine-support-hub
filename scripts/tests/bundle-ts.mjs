// Bundles a web TypeScript module (with the "@/..." alias) into a temporary ESM file for node tests.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const webDir = path.join(root, 'apps/web');
// Vite 8 no longer depends on esbuild. The web package declares it directly
// (minify: "esbuild" and these Node bundles).
const esbuild = createRequire(path.join(webDir, 'package.json'))('esbuild');

export async function importWebModule(relativePath) {
  const outfile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'msh-web-')), 'bundle.mjs');
  await esbuild.build({
    entryPoints: [path.join(webDir, relativePath)],
    bundle: true, format: 'esm', platform: 'node', target: 'node20', outfile, logLevel: 'error',
    alias: { '@': path.join(webDir, 'src') },
    define: { 'import.meta.env': '{}' },
  });
  return import(pathToFileURL(outfile).href);
}
export const catalogDir = path.join(webDir, 'public/data/catalog');
