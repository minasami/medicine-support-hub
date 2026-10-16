// Internal administrator command, never imported by the public Lambda or frontend.
import { makeAppwriteAuthorizer, withActor, HttpError } from '../../aws-core/lambda/auth.mjs';
import { pathToFileURL } from 'node:url';

export async function onboardEmployer({ pool, token, request, authorize = makeAppwriteAuthorizer() }) {
  const allowed = ['company_id', 'recruiter_user_id', 'company_name', 'approval_reference'];
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).some(k => !allowed.includes(k)))
    throw new HttpError(400, 'Unexpected onboarding fields');
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  if (!uuid(request.company_id) || !uuid(request.recruiter_user_id)
      || typeof request.approval_reference !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{2,119}$/.test(request.approval_reference)
      || (request.company_name !== undefined && (typeof request.company_name !== 'string' || !request.company_name.trim() || request.company_name.length > 200)))
    throw new HttpError(400, 'Invalid onboarding request');
  const validated = await authorize({ headers: { authorization: `Bearer ${token ?? ''}` } });
  if (!validated.isAuthorized) throw new HttpError(401, 'Authentication required');
  return withActor(pool, { requestContext: { authorizer: { lambda: validated.context } } }, async db => {
    // IAM/database credentials are the administrative authorization boundary.
    // A normal valid JWT (or recruiter role) is never sufficient.
    const { rows: principal } = await db.query('SELECT current_user AS principal');
    if (principal[0]?.principal !== 'core_employer_admin') throw new HttpError(403, 'Administrator database identity required');
    const { rows } = await db.query('SELECT core.admin_onboard_employer($1::uuid,$2::uuid,$3,$4) AS result',
      [request.company_id, request.recruiter_user_id, request.company_name ?? null, request.approval_reference]);
    return rows[0].result;
  });
}

async function main() {
  // Read a protected request file. JWT comes from an environment variable, never command-line args.
  const { readFileSync } = await import('node:fs');
  const { default: pg } = await import('pg');
  const { Signer } = await import('@aws-sdk/rds-signer');
  if (process.argv.length !== 3 || !process.env.ADMIN_DB_HOST || !process.env.ADMIN_DB_NAME || !process.env.RDS_CA_FILE || !process.env.ADMIN_JWT)
    throw new Error('Usage: ADMIN_DB_HOST=... ADMIN_DB_NAME=... RDS_CA_FILE=... ADMIN_JWT=... node admin/onboard-employer.mjs request.json');
  const username = 'core_employer_admin', region = 'us-east-1';
  const signer = new Signer({ hostname: process.env.ADMIN_DB_HOST, port: 5432, username, region });
  const pool = new pg.Pool({ host: process.env.ADMIN_DB_HOST, port: 5432, database: process.env.ADMIN_DB_NAME, user: username,
    password: () => signer.getAuthToken(), ssl: { rejectUnauthorized: true, ca: readFileSync(process.env.RDS_CA_FILE, 'utf8') },
    max: 1, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
  try {
    const result = await onboardEmployer({ pool, token: process.env.ADMIN_JWT, request: JSON.parse(readFileSync(process.argv[2], 'utf8')) });
    console.log(JSON.stringify(result));
  } finally { await pool.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.status ? error.message : 'Employer onboarding failed; no successful transaction confirmed'); process.exitCode = 1; });
}
