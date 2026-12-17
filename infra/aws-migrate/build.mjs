// Packages the migration runner. Uploads and deploys nothing - the workflow does that.
//
// Usage: node build.mjs infra/aws-pharmalink/migrations/051-public-price-comparison.sql infra/aws-pharmalink/migrations/052-reference-price-seed.sql
//        (files run in the order given; paths are from the repository root)
//
// RDS_CA_FILE must point at the official us-east-1 RDS CA bundle, or at global-bundle.pem from
// https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem. The build refuses a file that does not
// look like a PEM, because a bad CA fails at connect time inside the VPC where it is hardest to see.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');

const names = process.argv.slice(2);
if (!names.length) throw new Error('Pass the migration files to embed, in order, relative to the repository root');

const migrations = names.map((name) => {
  const abs = path.resolve(repoRoot, name);
  if (!fs.existsSync(abs)) throw new Error(`No such migration file: ${name}`);
  return { name: path.basename(name), sql: fs.readFileSync(abs, 'utf8') };
});

const caPath = process.env.RDS_CA_FILE;
if (!caPath) throw new Error('Set RDS_CA_FILE to the RDS CA bundle (global-bundle.pem)');
const ca = fs.readFileSync(caPath, 'utf8');
if (!ca.includes('-----BEGIN CERTIFICATE-----')) throw new Error('RDS_CA_FILE is not a PEM bundle');

const dist = path.join(here, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [path.join(here, 'lambda', 'migrate.mjs')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: path.join(dist, 'index.mjs'),
  external: ['@aws-sdk/client-ssm', '@aws-sdk/client-s3', '@aws-sdk/rds-signer', 'pg'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  define: { __MIGRATION_SQL__: JSON.stringify(migrations) },
});

fs.writeFileSync(path.join(dist, 'rds-ca.pem'), ca);
execFileSync('python3', ['-m', 'zipfile', '-c', path.join(dist, 'migrate.zip'), 'index.mjs', 'rds-ca.pem'], { cwd: dist });

console.log(JSON.stringify({ zip: path.join(dist, 'migrate.zip'), migrations: migrations.map((m) => m.name) }, null, 2));
