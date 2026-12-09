// Packages the deployment-time migration runner. Never uploads or deploys.
// Usage: node build-migrate.mjs 009-company-claims.sql 002-user-access.sql   (files run in the order given)
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const names = process.argv.slice(2);
if (!names.length) throw new Error('Pass the migration files to embed, in order');
const migrations = names.map(name => ({ name, sql: fs.readFileSync(path.join(here, 'migrations', name), 'utf8') }));
const out = path.join(here, 'dist', 'migrate');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
await build({ entryPoints: [path.join(here, 'lambda', 'migrate.mjs')], bundle: true, platform: 'node', target: 'node22', format: 'esm',
  outfile: path.join(out, 'index.mjs'), external: ['@aws-sdk/client-ssm', '@aws-sdk/client-s3'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: { '__MIGRATION_SQL__': JSON.stringify(migrations) } });
fs.copyFileSync(path.join(here, 'dist', 'api', 'rds-ca.pem'), path.join(out, 'rds-ca.pem'));
execFileSync('python3', ['-m', 'zipfile', '-c', path.join(here, 'dist', 'migrate.zip'), 'index.mjs', 'rds-ca.pem'], { cwd: out });
console.log('dist/migrate.zip', migrations.map(m => m.name).join(', '));
