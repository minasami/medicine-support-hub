// Program availability for Medical Aid: how many pharmacies hold stock for a catalog id.
// Separate function from the Rx API on purpose: this route has no Cognito authorizer
// (a program operator has no MedS Hub account) and the Rx handler runs every request
// through withSubject, which needs a verified subject. Auth here is a server-to-server
// bearer token read from Secrets Manager, compared in constant time.
import pg from 'pg';
import { Signer } from '@aws-sdk/rds-signer';
import { readFileSync } from 'node:fs';

const ca = readFileSync(new URL('./rds-ca.pem', import.meta.url), 'utf8');
const signer = new Signer({ hostname: process.env.DB_HOST, port: 5432, username: process.env.DB_USER, region: process.env.AWS_REGION });
let cachedToken = null;

async function expectedToken() {
  if (cachedToken) return cachedToken;
  const arn = process.env.PROGRAM_SERVICE_SECRET_ARN;
  if (!arn) return null;
  const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
  const out = await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: arn }));
  cachedToken = out.SecretString || null;
  return cachedToken;
}

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export const handler = async event => {
  const expected = await expectedToken();
  if (!expected) return reply(503, { error: 'Program availability is not configured' });
  const header = event.headers?.authorization || event.headers?.Authorization || '';
  if (!safeEqual(header.replace(/^Bearer\s+/i, '').trim(), expected)) return reply(401, { error: 'Unauthorized' });

  const raw = new URLSearchParams(event.rawQueryString || '').get('catalog_ids') || '';
  const ids = [...new Set(raw.split(',').map(v => v.trim()).filter(Boolean))];
  if (!ids.length) return reply(400, { error: 'catalog_ids required' });
  if (ids.length > 50) return reply(400, { error: 'at most 50 catalog_ids per call' });
  if (!ids.every(id => /^med_[A-Za-z0-9]+$/.test(id))) return reply(400, { error: 'invalid catalog id' });

  const client = new pg.Client({
    host: process.env.DB_HOST, port: 5432, database: process.env.DB_NAME, user: process.env.DB_USER,
    password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: true, ca },
    connectionTimeoutMillis: 8000, statement_timeout: 10000,
  });
  try {
    await client.connect();
    const rows = (await client.query('SELECT catalog_id, pharmacies_with_stock FROM app.program_availability($1::text[])', [ids])).rows;
    return reply(200, { ok: true, requested: ids.length, availability: rows });
  } catch (e) {
    console.error(JSON.stringify({ msg: 'program availability failed', code: e.code ?? e.name }));
    return reply(500, { error: 'Availability lookup failed', code: e.code ?? e.name ?? null });
  } finally {
    await client.end().catch(() => {});
  }
};
