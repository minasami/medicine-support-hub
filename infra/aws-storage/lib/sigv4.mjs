// Minimal AWS Signature V4 for S3 (no dependencies, so the Lambda zip and the migration script need no node_modules).
// Verified against the AWS documentation example vector and cross-checked against @aws-sdk/s3-request-presigner
// (see tests/sigv4.test.mjs). Presigning is a local computation: it makes no network call.
import { createHash, createHmac } from 'node:crypto';

const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
export const sha256Hex = data => createHash('sha256').update(data).digest('hex');
// RFC 3986 encoding as SigV4 requires (encodeURIComponent leaves !'()* alone).
export const uriEncode = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encodePath = key => key.split('/').map(uriEncode).join('/');
const amzDate = now => new Date(now).toISOString().replace(/[:-]|\.\d{3}/g, '');

export function s3Target(bucket, region, key) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('bucket name must be DNS-safe without dots');
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  return { host, path: '/' + encodePath(key) };
}

function signingKey(secret, date, region, service) {
  return hmac(hmac(hmac(hmac('AWS4' + secret, date), region), service), 'aws4_request');
}

const canonicalQuery = query =>
  Object.entries(query).map(([k, v]) => [uriEncode(k), uriEncode(String(v))]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`).join('&');

function canonicalHeaders(headers) {
  const entries = Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return { block: entries.map(([k, v]) => `${k}:${v}\n`).join(''), signed: entries.map(([k]) => k).join(';') };
}

/** Query-string presigned URL. `headers` (besides host) become signed headers the caller MUST send unchanged. */
export function presignUrl({ method, host, path, query = {}, headers = {}, region, service = 's3', credentials, now = Date.now(), expiresIn = 300 }) {
  if (!(expiresIn >= 1 && expiresIn <= 604800)) throw new Error('expiresIn must be 1..604800 seconds');
  const dt = amzDate(now), date = dt.slice(0, 8), scope = `${date}/${region}/${service}/aws4_request`;
  const { block, signed } = canonicalHeaders({ host, ...headers });
  const q = {
    ...query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${credentials.accessKeyId}/${scope}`,
    'X-Amz-Date': dt,
    'X-Amz-Expires': String(expiresIn),
    'X-Amz-SignedHeaders': signed,
    ...(credentials.sessionToken ? { 'X-Amz-Security-Token': credentials.sessionToken } : {}),
  };
  const cq = canonicalQuery(q);
  const canonical = [method, path, cq, block, signed, 'UNSIGNED-PAYLOAD'].join('\n');
  const sts = ['AWS4-HMAC-SHA256', dt, scope, sha256Hex(canonical)].join('\n');
  const signature = createHmac('sha256', signingKey(credentials.secretAccessKey, date, region, service)).update(sts).digest('hex');
  return { url: `https://${host}${path}?${cq}&X-Amz-Signature=${signature}`, signature, signedHeaders: signed.split(';'), expiresIn };
}

/** Authorization-header signature for server-side calls (HEAD/PUT/DELETE). Returns the full header set to send. */
export function signRequest({ method, host, path, query = {}, headers = {}, payloadHash, region, service = 's3', credentials, now = Date.now() }) {
  const dt = amzDate(now), date = dt.slice(0, 8), scope = `${date}/${region}/${service}/aws4_request`;
  const h = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': dt, ...headers, ...(credentials.sessionToken ? { 'x-amz-security-token': credentials.sessionToken } : {}) };
  const { block, signed } = canonicalHeaders(h);
  const canonical = [method, path, canonicalQuery(query), block, signed, payloadHash].join('\n');
  const sts = ['AWS4-HMAC-SHA256', dt, scope, sha256Hex(canonical)].join('\n');
  const signature = createHmac('sha256', signingKey(credentials.secretAccessKey, date, region, service)).update(sts).digest('hex');
  const { host: _omit, ...send } = h;
  return { ...send, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}` };
}

export const credentialsFromEnv = (env = process.env) => {
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) throw new Error('AWS credentials are not available in the environment');
  return { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN || undefined };
};

export const EMPTY_SHA256 = sha256Hex('');
