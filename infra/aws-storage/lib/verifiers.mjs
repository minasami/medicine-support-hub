// Pluggable request-identity verifiers. Contract: async (headers) => { provider, subject, owner } | null (null = deny, fail closed).
// `appwrite` mirrors infra/aws-core/lambda/auth.mjs (validate the Appwrite session JWT at <endpoint>/account).
// `cognito` verifies a Cognito access/id token offline against the user pool JWKS (RS256).
// The phase 2 API can replace either with its own verifier (and map subject -> shared user id through `owner`).
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { OWNER_RE } from './registry.mjs';

const bearer = headers => {
  const h = headers?.authorization ?? headers?.Authorization ?? '';
  const m = /^Bearer ([A-Za-z0-9._-]{1,4096})$/.exec(h);
  return m ? m[1] : null;
};
const ident = (provider, subject) => (typeof subject === 'string' && OWNER_RE.test(subject) ? { provider, subject, owner: subject } : null);

export const appwriteVerifier = ({ fetchImpl = fetch, endpoint, project } = {}) => async headers => {
  const jwt = bearer(headers);
  if (!jwt || !endpoint?.startsWith('https://') || !project) return null;
  try {
    const res = await fetchImpl(`${endpoint.replace(/\/$/, '')}/account`, {
      headers: { 'X-Appwrite-Project': project, 'X-Appwrite-JWT': jwt }, signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!res.ok) return null;
    const user = await res.json();
    if (user?.status !== true) return null;
    if (!user.email && !user.phone) return null; // anonymous Appwrite sessions are never allowed to use storage
    return ident('appwrite', user.$id);
  } catch { return null; }
};

const b64u = s => Buffer.from(s, 'base64url');
export const cognitoVerifier = ({ fetchImpl = fetch, issuer, clientId, now = () => Date.now(), jwksTtlMs = 3600_000, refreshCooldownMs = 60_000 } = {}) => {
  let cache = { at: 0, keys: null };
  const jwks = async force => {
    if (cache.keys && (force ? now() - cache.at < refreshCooldownMs : now() - cache.at < jwksTtlMs)) return cache.keys; // a forged kid cannot force a fetch per request
    const res = await fetchImpl(`${issuer}/.well-known/jwks.json`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!res.ok) throw new Error('jwks');
    cache = { at: now(), keys: (await res.json()).keys || [] };
    return cache.keys;
  };
  return async headers => {
    const token = bearer(headers);
    if (!token || !issuer?.startsWith('https://') || !clientId) return null;
    try {
      const [h, p, s, extra] = token.split('.');
      if (!h || !p || !s || extra !== undefined) return null;
      const header = JSON.parse(b64u(h).toString()), claims = JSON.parse(b64u(p).toString());
      if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
      let jwk = (await jwks(false)).find(k => k.kid === header.kid);
      if (!jwk) jwk = (await jwks(true)).find(k => k.kid === header.kid); // key rotation
      if (!jwk || jwk.kty !== 'RSA') return null;
      const ok = cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: 'jwk' }), b64u(s));
      if (!ok || claims.iss !== issuer || !(claims.exp * 1000 > now()) || (claims.nbf != null && claims.nbf * 1000 > now())) return null;
      const audOk = claims.token_use === 'access' ? claims.client_id === clientId : claims.token_use === 'id' ? claims.aud === clientId : false;
      return audOk ? ident('cognito', claims.sub) : null;
    } catch { return null; }
  };
};

export function makeVerifier(env = process.env, deps = {}) {
  const mode = env.AUTH_MODE || 'appwrite';
  if (mode === 'appwrite') return appwriteVerifier({ endpoint: env.APPWRITE_ENDPOINT, project: env.APPWRITE_PROJECT, ...deps });
  if (mode === 'cognito') return cognitoVerifier({ issuer: env.COGNITO_ISSUER, clientId: env.COGNITO_CLIENT_ID, ...deps });
  throw new Error(`Unknown AUTH_MODE ${mode}`);
}

/** Stop-gap role source: STORAGE_ADMIN_SUBJECTS="appwrite:<id>,cognito:<sub>" (ids, not secrets). Replace with the phase 2 role table. */
export const adminChecker = (list = '') => {
  const set = new Set(String(list).split(',').map(s => s.trim()).filter(Boolean));
  return identity => set.has(`${identity.provider}:${identity.subject}`);
};
