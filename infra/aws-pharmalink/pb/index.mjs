import pg from 'pg';
import { readFileSync } from 'node:fs';
const ca = readFileSync(new URL('./rds-ca.pem', import.meta.url), 'utf8');
export const handler = async event => {
  const out = { steps: [] };
  const c = new pg.Client({ host: event.host, port: 5432, database: event.database, user: event.user,
    password: event.token, ssl: { rejectUnauthorized: true, ca }, connectionTimeoutMillis: 8000, statement_timeout: 120000 });
  try {
    await c.connect();
    out.steps.push('connected as ' + event.user);
    for (const s of event.statements) {
      try { await c.query(s.sql); out.steps.push('ok ' + s.name); }
      catch (e) { out.steps.push('FAILED ' + s.name + ': ' + String(e.message).slice(0, 300)); }
    }
    if (event.readback) out.readback = (await c.query(event.readback)).rows;
  } catch (e) { out.error = String(e.message).slice(0, 300); }
  finally { await c.end().catch(() => {}); }
  return out;
};
