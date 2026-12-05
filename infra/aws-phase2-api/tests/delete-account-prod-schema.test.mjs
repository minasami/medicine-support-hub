// Production has no app.user_access (migration 002 was never applied there): the delete must still work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('delete_my_data runs without app.user_access', async () => {
  const sql = new PGlite();
  for (const f of ['001-app-schema', '003-rx-prescription-create', '004-rx-consents', '005-rx-confidence-insert', '007-delete-own-data', '008-delete-own-data-optional-access']) await sql.exec(await read(`../migrations/${f}.sql`));
  await sql.exec(`INSERT INTO app.prescriptions(id,user_id,status,confidence_score) VALUES ('r1','u1','parsed',0.9);
    INSERT INTO app.prescription_items(id,prescription_id,drug_name,suggested_dose,confidence) VALUES ('i1','r1','X','',0.9);
    INSERT INTO app.rx_consents(user_id) VALUES ('u1');`);
  assert.equal((await sql.query("SELECT to_regclass('app.user_access') IS NULL AS gone")).rows[0].gone, true);
  await sql.exec('SET SESSION AUTHORIZATION app_api');
  await sql.exec("SELECT set_config('msh.subject','u1',false)");
  const r = await sql.query('SELECT app.delete_my_data() AS s');
  assert.equal(r.rows[0].s.prescriptions_deleted, 1);
  await sql.exec('SET SESSION AUTHORIZATION postgres');
  for (const t of ['prescriptions', 'prescription_items', 'rx_consents']) assert.equal(Number((await sql.query(`SELECT count(*) n FROM app.${t}`)).rows[0].n), 0, t);
});
