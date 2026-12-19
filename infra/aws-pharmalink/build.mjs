// Local packaging only, following PR #287's esbuild + zip layout. Never uploads/deploys.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
const here = path.dirname(fileURLToPath(import.meta.url));
if (!process.env.RDS_CA_FILE) throw new Error('Set RDS_CA_FILE to the official us-east-1 RDS CA PEM bundle');
const ca = fs.readFileSync(process.env.RDS_CA_FILE, 'utf8');
if (!ca.includes('-----BEGIN CERTIFICATE-----')) throw new Error('Invalid CA bundle');
const dist = path.join(here, 'dist');
fs.mkdirSync(dist, { recursive: true });
for (const fn of ['api', 'authorizer']) {
  const dir = path.join(dist, fn);
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
  await build({ entryPoints: [path.join(here, 'lambda', `${fn}.mjs`)], bundle: true, platform: 'node', target: 'node22', format: 'esm', outfile: path.join(dir, 'index.mjs'),
    // The handler loads the Lambda runtime's own AWS SDK by path (/var/runtime/node_modules/...), which esbuild
    // cannot resolve on a build machine. Keeping it external leaves that import in the bundle for the runtime.
    external: ['/var/runtime/*'],
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  const files = ['index.mjs'];
  if (fn === 'api') { fs.writeFileSync(path.join(dir, 'rds-ca.pem'), ca); files.push('rds-ca.pem'); }
  execFileSync('python3', ['-m', 'zipfile', '-c', path.join(dist, `${fn}.zip`), ...files], { cwd: dir });
}
