// Non-production proof for a catalogue repair migration: run the generated statement against embedded
// PostgreSQL (PGlite) holding the live catalogue documents it names, and print what it did to each row.
//
//   node test/catalogue-repair.mjs /tmp/generated.sql \
//     scripts/medicine-pages/data/catalogue-repair-plan-1-published-strength.json /tmp/medicines-export.json [--drift]
//
// --drift changes one row's planned field first, to prove that a row which moved since the plan was built
// is skipped and left alone rather than overwritten.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const [sqlPath, planPath, exportPath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const DRIFT = process.argv.includes('--drift');
if (!sqlPath || !planPath || !exportPath) throw new Error('usage: node test/catalogue-repair.mjs <sql> <plan.json> <export.json> [--drift]');

const sql = await readFile(path.resolve(sqlPath), 'utf8');
const plan = JSON.parse(await readFile(path.resolve(planPath), 'utf8'));
const exportRows = JSON.parse(await readFile(path.resolve(exportPath), 'utf8'));
const byCid = new Map(exportRows.map((r) => [Number(r.canonical_id), r]));

const fieldsOf = (a) => (Array.isArray(a.fields) ? a.fields : [{ field: a.field, current_value: a.current_value, proposed_value: a.proposed_value }]);

// Only the rows the statement names, with the whole document, exactly as the catalogue API serves it.
const wanted = [...new Set(plan.actions.map((a) => Number(a.canonical_id)))];
const docs = wanted.map((cid) => {
  const row = byCid.get(cid);
  if (!row) throw new Error(`row ${cid} is not in the export`);
  return row;
});

const db = new PGlite();
await db.exec(`CREATE SCHEMA catalog; CREATE TABLE catalog."medicines" (id text PRIMARY KEY, doc jsonb NOT NULL);`);
for (const doc of docs) {
  await db.query(`INSERT INTO catalog."medicines" (id, doc) VALUES ($1, $2::jsonb)`, [doc.$id, JSON.stringify(doc)]);
}

let drifted = null;
if (DRIFT) {
  const a = plan.actions[0];
  const f = fieldsOf(a)[0];
  drifted = { cid: Number(a.canonical_id), field: f.field };
  await db.query(
    `UPDATE catalog."medicines" SET doc = jsonb_set(doc, ARRAY[$1], to_jsonb($2::text), true) WHERE doc->>'canonical_id' = $3`,
    [f.field, 'CHANGED SINCE THE PLAN WAS BUILT', String(drifted.cid)],
  );
}

const before = new Map();
for (const cid of wanted) {
  const { rows } = await db.query(`SELECT doc FROM catalog."medicines" WHERE doc->>'canonical_id' = $1`, [String(cid)]);
  before.set(cid, rows[0].doc);
}

let failed = null;
try {
  await db.exec(sql);
} catch (e) {
  failed = String(e.message).slice(0, 400);
}

const report = { rows: [], failed, drifted };
for (const action of plan.actions) {
  const cid = Number(action.canonical_id);
  const { rows } = await db.query(`SELECT doc FROM catalog."medicines" WHERE doc->>'canonical_id' = $1`, [String(cid)]);
  const after = rows[0]?.doc;
  const entry = { canonical_id: cid, fields: [] };
  for (const f of fieldsOf(action)) {
    const was = before.get(cid)?.[f.field] ?? null;
    const now = after?.[f.field] ?? null;
    entry.fields.push({
      field: f.field,
      was,
      now,
      outcome: now === f.proposed_value ? 'proposed' : was === now ? 'unchanged' : 'CHANGED-ELSEWHERE',
    });
  }
  report.rows.push(entry);
}
report.summary = report.rows.reduce(
  (acc, r) => {
    for (const f of r.fields) acc[f.outcome] = (acc[f.outcome] ?? 0) + 1;
    return acc;
  },
  {},
);
// Nothing outside the planned fields may move.
report.otherFieldsTouched = [];
for (const cid of wanted) {
  const { rows } = await db.query(`SELECT doc FROM catalog."medicines" WHERE doc->>'canonical_id' = $1`, [String(cid)]);
  const after = rows[0].doc;
  const was = before.get(cid);
  const planned = new Set(plan.actions.filter((a) => Number(a.canonical_id) === cid).flatMap((a) => fieldsOf(a).map((f) => f.field)));
  for (const key of new Set([...Object.keys(was), ...Object.keys(after)])) {
    if (planned.has(key)) continue;
    if (JSON.stringify(was[key]) !== JSON.stringify(after[key])) report.otherFieldsTouched.push({ canonical_id: cid, field: key });
  }
}
console.log(JSON.stringify(report, null, 1));
await db.close();
if (failed || report.otherFieldsTouched.length) process.exit(1);
