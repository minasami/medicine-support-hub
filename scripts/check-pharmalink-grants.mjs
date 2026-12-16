#!/usr/bin/env node
/**
 * Fails the build when the jobs handler writes a column pharmalink_api is not granted.
 *
 * Why this exists: the module grants write privileges per column, and the handler's column lists grow as
 * features land. Twice now a new column (applicant_name, applicant_email, notify_state) was written by the
 * handler without a matching GRANT, and the result was every write route answering 403 "Access denied" -
 * which reads like an authentication problem and is not one. Nothing else in the build notices, because the
 * SQL and the JavaScript are never compared.
 *
 * No credentials, no network: it reads the handler and the migrations in this repository and compares them.
 * Exit code 1 with a loud message naming the missing column and the table.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const handlerPath = join(root, 'infra/aws-pharmalink/handler.mjs');
const migrationsDir = join(root, 'infra/aws-pharmalink/migrations');

const handler = readFileSync(handlerPath, 'utf8');
const sql = readdirSync(migrationsDir)
  .filter(name => name.endsWith('.sql'))
  .sort()
  .map(name => readFileSync(join(migrationsDir, name), 'utf8'))
  .join('\n');

const normalise = value => value.trim().replace(/["']/g, '').toLowerCase();
const splitColumns = value => value.split(',').map(normalise).filter(Boolean);

/** Columns the handler inserts or updates, per table. */
const written = new Map();
const record = (table, kind, columns) => {
  const key = `${kind}:${table.toLowerCase()}`;
  const current = written.get(key) ?? new Set();
  for (const column of columns) current.add(column);
  written.set(key, current);
};

for (const match of handler.matchAll(/INSERT\s+INTO\s+pharmalink\.(\w+)\s*\(([^)]*)\)/gi)) {
  record(match[1], 'insert', splitColumns(match[2]));
}
for (const match of handler.matchAll(/UPDATE\s+pharmalink\.(\w+)\s+SET\s+([\s\S]*?)(?:\bWHERE\b|\bRETURNING\b)/gi)) {
  // "col = $1, other = COALESCE(other, $2)" -> col, other
  const columns = match[2].split(',').map(part => normalise(part.split('=')[0])).filter(column => /^[a-z_][a-z0-9_]*$/.test(column));
  record(match[1], 'update', columns);
}

/** Columns the migrations grant, per table and privilege. */
const granted = new Map();
for (const match of sql.matchAll(/GRANT\s+(INSERT|UPDATE)\s*\(([^)]*)\)\s+ON\s+pharmalink\.(\w+)\s+TO\s+pharmalink_api/gi)) {
  const key = `${match[1].toLowerCase()}:${match[3].toLowerCase()}`;
  const current = granted.get(key) ?? new Set();
  for (const column of splitColumns(match[2])) current.add(column);
  granted.set(key, current);
}

const problems = [];
for (const [key, columns] of written) {
  const allowed = granted.get(key) ?? new Set();
  for (const column of columns) {
    if (!allowed.has(column)) {
      const [kind, table] = key.split(':');
      problems.push(`${table}: the handler writes ${column} on ${kind.toUpperCase()} but pharmalink_api is not granted it`);
    }
  }
}

if (problems.length) {
  console.error('pharmalink write privileges do not cover what the handler writes:');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('');
  console.error('Every one of these becomes a silent 403 "Access denied" on that route in production.');
  console.error('Add a migration under infra/aws-pharmalink/migrations/ that grants the column to pharmalink_api.');
  process.exit(1);
}

console.log(`pharmalink grants cover every column the handler writes (${written.size} statement shapes checked).`);
