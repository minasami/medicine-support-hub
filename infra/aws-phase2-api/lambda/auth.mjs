// Pluggable caller verification for the Phase 2 API (API Gateway HTTP API v2 + Lambda REQUEST authorizer).
//
// AUTH_MODE selects the verifier(s), comma separated, tried in order:
//   appwrite  Appwrite JWT from account.createJWT(), validated by GET <APPWRITE_ENDPOINT>/account.
//             COST: one Appwrite API request per authorizer invocation (cache TTL in template.yaml cuts this).
//             Appwrite JWTs are HS256-signed with a project secret we do not hold, so they cannot be checked offline.
//   cognito   Cognito User Pool JWT (RS256), verified offline against the pool JWKS (one JWKS fetch per cold start).
// Both produce the same context: { authProvider, authSubject }, where authSubject is the MedS Hub user id that owns rows
// (the Appwrite user $id). For Cognito, users migrated from Appwrite carry it in `custom:appwrite_id`; new users use `sub`.
// The authorizer runs OUTSIDE the VPC (it needs internet for Appwrite / JWKS) and has no database permissions.
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

export const SUBJECT_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/;
export const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,255}$/;
const BEARER_RE = /^Bearer ([A-Za-z0-9._-]{20,4096})$/;
const deny = Object.freeze({ isAuthorized: false });
const bearer = event => {
  const header = event?.headers?.authorization ?? event?.headers?.Authorization ?? '';
  return BEARER_RE.exec(header)?.[1] ?? null;
};

export const makeAppwriteVerifier = ({ fetchImpl = fetch, endpoint, project }) => async token => {
  if (!endpoint?.startsWith('https://') || !project) return null;
  const res = await fetchImpl(`${endpoint.replace(/\/$/, '')}/account`, {
    headers: { 'X-Appwrite-Project': project, 'X-Appwrite-JWT': token }, signal: AbortSignal.timeout(5000), redirect: 'error',
  });
  if (!res.ok) return null;
  const user = await res.json();
  // Labels / prefs / teams are ignored: Rx pharmacy access lives in app.pharmacy_members, never in IdP claims.
  if (user?.status !== true || typeof user.$id !== 'string' || !SUBJECT_RE.test(user.$id)) return null;
  return { authProvider: 'appwrite', authSubject: user.$id };
};

const b64json = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export const makeCognitoVerifier = ({ fetchImpl = fetch, region, userPoolId, clientIds, now = () => Date.now(), jwksTtlMs = 3600000 }) => {
  const issuer = region && userPoolId ? `https://cognito-idp.${region}.amazonaws.com/${userPoolId}` : null;
  const allowedClients = new Set(String(clientIds || '').split(',').map(s => s.trim()).filter(Boolean));
  let keys = null, keysAt = 0;
  const loadKeys = async force => {
    if (!force && keys && now() - keysAt < jwksTtlMs) return keys;
    const res = await fetchImpl(`${issuer}/.well-known/jwks.json`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!res.ok) throw new Error('jwks fetch failed');
    const body = await res.json();
    keys = new Map((body.keys || []).filter(k => k.kty === 'RSA' && k.kid).map(k => [k.kid, createPublicKey({ key: k, format: 'jwk' })]));
    keysAt = now();
    return keys;
  };
  return async token => {
    if (!issuer || !allowedClients.size) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = b64json(parts[0]), claims = b64json(parts[1]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    let key = (await loadKeys(false)).get(header.kid);
    if (!key) key = (await loadKeys(true)).get(header.kid); // key rotation
    if (!key) return null;
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
    if (!cryptoVerify('RSA-SHA256', signed, key, Buffer.from(parts[2], 'base64url'))) return null;
    const t = Math.floor(now() / 1000), skew = 60;
    if (claims.iss !== issuer || typeof claims.exp !== 'number' || claims.exp + skew < t) return null;
    if (typeof claims.nbf === 'number' && claims.nbf - skew > t) return null;
    if (claims.token_use === 'id') { if (!allowedClients.has(claims.aud)) return null; }
    else if (claims.token_use === 'access') { if (!allowedClients.has(claims.client_id)) return null; }
    else return null;
    const subject = claims['custom:appwrite_id'] ?? claims.sub;
    if (typeof subject !== 'string' || !SUBJECT_RE.test(subject)) return null;
    // The verified address and name the pool already holds travel with the identity, so a person who signs up
    // and applies straight away reaches the employer as themselves. Only a verified email is passed on, and a
    // missing claim stays absent rather than being guessed. Nothing is read from the request itself.
    const email = claims.email_verified === true && typeof claims.email === 'string' && EMAIL_RE.test(claims.email) ? claims.email : undefined;
    const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim().slice(0, 200) : undefined;
    return { authProvider: 'cognito', authSubject: subject, ...(email ? { authEmail: email } : {}), ...(name ? { authName: name } : {}) };
  };
};

// verifiers: array of async token => identity|null. First non-null wins. Any error fails closed for that verifier.
export const makeAuthorizer = ({ verifiers }) => async event => {
  const token = bearer(event);
  if (!token || !verifiers?.length) return deny;
  for (const v of verifiers) {
    try {
      const identity = await v(token);
      if (identity) return { isAuthorized: true, context: identity };
    } catch { /* try next verifier; never echo token or error */ }
  }
  return deny;
};

// Mode strings: "appwrite", "cognito", "both" (= appwrite,cognito) or a comma list. Unknown value => null (caller keeps its fallback).
export const parseAuthModes = value => {
  const out = [];
  for (const raw of String(value ?? '').split(',')) {
    const m = raw.trim().toLowerCase();
    if (!m) continue;
    for (const one of m === 'both' ? ['appwrite', 'cognito'] : [m]) {
      if (!['appwrite', 'cognito'].includes(one)) return null;
      if (!out.includes(one)) out.push(one);
    }
  }
  return out.length ? out : null;
};

export const verifiersForModes = (modes, env = process.env, fetchImpl = fetch) => modes.map(mode => {
  if (mode === 'appwrite') return makeAppwriteVerifier({ fetchImpl, endpoint: env.APPWRITE_ENDPOINT, project: env.APPWRITE_PROJECT });
  if (mode === 'cognito') return makeCognitoVerifier({ fetchImpl, region: env.COGNITO_REGION || env.AWS_REGION, userPoolId: env.COGNITO_USER_POOL_ID, clientIds: env.COGNITO_CLIENT_IDS });
  throw new Error(`Unknown AUTH_MODE ${mode}`);
});

export const verifiersFromEnv = (env = process.env, fetchImpl = fetch) => {
  const modes = parseAuthModes(env.AUTH_MODE || 'appwrite');
  if (!modes) throw new Error(`Unknown AUTH_MODE ${env.AUTH_MODE}`);
  return verifiersForModes(modes, env, fetchImpl);
};

// Runtime switch: the mode lives in an SSM parameter so it can be flipped in the console without a deploy.
// readValue: async () => string (the parameter value). Cached for ttlMs. Fail safe: on a read error or an invalid value
// keep the last good value; before any good value, use the fallback (the AUTH_MODE environment value).
export const makeModeProvider = ({ readValue, fallback, ttlMs = 30000, now = () => Date.now() }) => {
  let modes = parseAuthModes(fallback) ?? ['appwrite'];
  let at = -Infinity;
  return async () => {
    if (now() - at < ttlMs) return modes;
    at = now(); // also throttles retries after a failure
    try {
      const parsed = parseAuthModes(await readValue());
      if (parsed) modes = parsed;
    } catch { /* keep last good value */ }
    return modes;
  };
};

// Like makeAuthorizer, but the verifier list is resolved on each call (cached by the provider).
export const makeDynamicAuthorizer = ({ getModes, env = process.env, fetchImpl = fetch }) => {
  const built = new Map();
  const verifiersFor = modes => {
    const key = modes.join(',');
    if (!built.has(key)) built.set(key, verifiersForModes(modes, env, fetchImpl));
    return built.get(key);
  };
  return async event => makeAuthorizer({ verifiers: verifiersFor(await getModes()) })(event);
};

export class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// Identity ONLY from the authorizer context (Lambda authorizer) or, if the API is later switched to the native HTTP API
// JWT authorizer for Cognito, from its verified claims. Never from body, query or headers.
// Callers disagree about the field names: withSubject reads provider/subject, while the phase-2 handler's
// callerIdentity() reads authProvider/authSubject and passes them straight into the admin wrapper functions. It
// read undefined twice, so those functions saw (null, null) and answered 42501 - the employer screen 403d for
// every administrator. Both spellings are returned until the handler is updated to the canonical pair.
const withClaims = (provider, subject, email, name) => ({
  provider, subject, authProvider: provider, authSubject: subject,
  ...(typeof email === 'string' && EMAIL_RE.test(email) ? { email } : {}),
  ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 200) } : {}),
});
export const identityFromEvent = event => {
  const auth = event?.requestContext?.authorizer;
  const lambda = auth?.lambda;
  if (lambda && ['appwrite', 'cognito'].includes(lambda.authProvider) && typeof lambda.authSubject === 'string' && SUBJECT_RE.test(lambda.authSubject))
    return withClaims(lambda.authProvider, lambda.authSubject, lambda.authEmail, lambda.authName);
  const claims = auth?.jwt?.claims;
  const subject = claims?.['custom:appwrite_id'] ?? claims?.sub;
  if (claims && typeof subject === 'string' && SUBJECT_RE.test(subject))
    return withClaims('cognito', subject, claims.email_verified === true ? claims.email : undefined, claims.name);
  throw new HttpError(401, 'Authentication required');
};

// Runs work(db, subject) in one transaction with msh.subject set transaction-locally for RLS. Pooled connections
// cannot leak identity: set_config(..., true) ends with the transaction.
export async function withSubject(pool, event, work) {
  const { subject, email } = identityFromEvent(event);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // msh.email carries the verified email claim only; app.caller_email() reads it for email-keyed admin grants.
    await db.query("SELECT set_config('msh.subject', $1, true), set_config('msh.email', $2, true)", [subject, email ?? '']);
    const result = await work(db, subject);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try { await db.query('ROLLBACK'); } catch { /* released below */ }
    throw error;
  } finally { db.release(); }
}
