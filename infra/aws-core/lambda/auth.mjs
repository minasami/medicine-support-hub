// Shared request-identity helper for MSH module Lambdas (API Gateway HTTP API v2 + Lambda authorizer).
// Contract: docs/architecture/msh-unified-core.md. Identity comes ONLY from the authorizer context,
// which is produced after server-side token validation (makeAppwriteAuthorizer). Never from body/query/headers.
export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const MODULES = Object.freeze(['crm', 'pharmalink', 'patient']);

// Validates an Appwrite JWT against <endpoint>/account (PR #287 boundary). Fails closed.
export const makeAppwriteAuthorizer = ({ fetchImpl = fetch, endpoint = process.env.APPWRITE_ENDPOINT, project = process.env.APPWRITE_PROJECT } = {}) => async event => {
  const deny = { isAuthorized: false };
  const header = event.headers?.authorization ?? event.headers?.Authorization ?? '';
  const match = /^Bearer ([A-Za-z0-9._-]{1,4096})$/.exec(header);
  if (!match || !endpoint?.startsWith('https://') || !project) return deny;
  try {
    const res = await fetchImpl(`${endpoint.replace(/\/$/, '')}/account`, {
      headers: { 'X-Appwrite-Project': project, 'X-Appwrite-JWT': match[1] }, signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!res.ok) return deny;
    const user = await res.json();
    if (user?.status !== true || typeof user.$id !== 'string' || !user.$id || user.$id.length > 256) return deny;
    // Labels/prefs/teams from the IdP are deliberately ignored: roles live only in core.module_roles.
    return { isAuthorized: true, context: { authProvider: 'appwrite', authSubject: user.$id } };
  } catch { return deny; }
};

const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,255}$/;
export const identityFromEvent = event => {
  const id = event?.requestContext?.authorizer?.lambda;
  if (!id || !['appwrite', 'cognito'].includes(id.authProvider) || typeof id.authSubject !== 'string' || !id.authSubject || id.authSubject.length > 256)
    throw new HttpError(401, 'Authentication required');
  // The authorizer already verified the token; the email and name it carries come along so a first-touch
  // account can be reached. Only a validated address is passed on, and an absent claim stays absent.
  return {
    provider: id.authProvider,
    subject: id.authSubject,
    email: typeof id.authEmail === 'string' && EMAIL_RE.test(id.authEmail) ? id.authEmail : undefined,
    name: typeof id.authName === 'string' && id.authName.trim() ? id.authName.trim().slice(0, 200) : undefined,
  };
};

// Runs `work(db, actorId)` in one transaction with msh.user_id set (transaction-local) for RLS.
export async function withActor(pool, event, work) {
  const identity = identityFromEvent(event);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // First touch: a verified identity gets its core.users row here, so a brand-new account can use the
    // module at all. This creates no membership, no role and no company - those keep their own rules.
    // First touch carries the verified email and name the token already holds, so the account is reachable
    // from the first request. Blanks are filled; anything already stored is never overwritten.
    const { rows } = await db.query('SELECT core.provision_user($1,$2,$3,$4) AS id',
      [identity.provider, identity.subject, identity.email ?? null, identity.name ?? null]);
    const actor = rows[0]?.id;
    if (!actor) throw new HttpError(403, 'Active shared user required');
    await db.query("SELECT set_config('msh.user_id',$1,true)", [actor]);
    const result = await work(db, actor);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch { /* connection released below */ }
    throw error;
  } finally { db.release(); }
}

export async function requireModuleRole(db, companyId, module, roles) {
  if (!MODULES.includes(module) || !Array.isArray(roles) || !roles.length) throw new Error('Invalid role check');
  const { rows } = await db.query('SELECT core.has_module_role($1::uuid,$2,$3::text[]) AS ok', [companyId, module, roles]);
  if (!rows[0]?.ok) throw new HttpError(403, `Active company membership and ${module} role required`);
}
