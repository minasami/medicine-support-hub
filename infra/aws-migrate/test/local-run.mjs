// Non-production proof: run the same files through the same readback against embedded PostgreSQL (PGlite).
// No AWS, no network, no credentials. If this passes, the runner's logic is sound; it says nothing about
// whether the deployed role may connect, which only the first real run can answer.
//
//   node test/local-run.mjs infra/aws-pharmalink/migrations/051-public-price-comparison.sql \
//                          infra/aws-pharmalink/migrations/052-reference-price-seed.sql
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { parseObjects, readback } from '../lib/readback.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const read = (rel) => readFile(path.resolve(repoRoot, rel), 'utf8');

const names = process.argv.slice(2);
if (!names.length) throw new Error('Pass the migration files to run, relative to the repository root');

// The chain the target migrations depend on. Same files the repo's own tests load.
const BASE = [
  'infra/aws-core/migrations/000-core.sql',
  'infra/aws-phase2-api/migrations/001-app-schema.sql',
  'infra/aws-pharmalink/migrations/001-pharmalink.sql',
  'infra/aws-pharmalink/migrations/047-medicine-reference-prices.sql',
  'infra/aws-pharmalink/migrations/048-supplier-price-lists.sql',
];

const db = new PGlite();
const steps = [];
for (const rel of BASE) {
  await db.exec(await read(rel));
  steps.push(`base ${path.basename(rel)}`);
}

const migrations = [];
for (const rel of names) migrations.push({ name: path.basename(rel), sql: await read(rel) });

let failed = false;
for (const m of migrations) {
  try {
    await db.exec(m.sql);
    steps.push(`applied ${m.name}`);
  } catch (e) {
    failed = true;
    steps.push(`FAILED ${m.name}: ${String(e.message).slice(0, 300)}`);
  }
}

const planned = parseObjects(migrations);
const report = await readback(db, planned);
const out = { ok: !failed && report.missing.length === 0, migrations: migrations.map((m) => m.name), steps, readback: report, missing: report.missing };
console.log(JSON.stringify(out, null, 2));
await db.close();
if (!out.ok) process.exit(1);
