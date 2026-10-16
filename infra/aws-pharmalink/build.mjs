// Bundles the Pharmalink Lambdas into dist/{api,authorizer}.zip. Builds only; never deploys.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.resolve(here, '../..');
const esbuild = createRequire(createRequire(path.join(root, 'apps/web/package.json')).resolve('vite'))('esbuild');
const dist = path.join(here, 'dist'); fs.rmSync(dist, { recursive: true, force: true }); fs.mkdirSync(dist);
const nodePaths = [path.join(here, 'node_modules'), path.join(root, 'infra/aws-phase1/api/node_modules')];
for (const fn of ['api', 'authorizer']) {
  const dir = path.join(dist, fn); fs.mkdirSync(dir);
  await esbuild.build({ entryPoints: [path.join(here, 'lambda', `${fn}.mjs`)], bundle: true, platform: 'node', target: 'node22', format: 'esm',
    outfile: path.join(dir, 'index.mjs'), nodePaths, logLevel: 'error',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  execFileSync('python3', ['-m', 'zipfile', '-c', path.join(dist, `${fn}.zip`), path.join(dir, 'index.mjs')]);
}
console.log(JSON.stringify({ zips: fs.readdirSync(dist).filter(f => f.endsWith('.zip')) }));
