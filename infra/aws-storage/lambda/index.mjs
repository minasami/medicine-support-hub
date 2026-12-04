// meds-hub-storage-api: presigned-URL broker for the private S3 storage bucket (replaces Appwrite Storage buckets).
// Runs OUTSIDE the VPC (it needs internet to validate the session token) and has no database: object ownership is stored
// as S3 object metadata (x-amz-meta-owner) that the presigned PUT signs, so a client cannot choose another owner.
// Routes (API Gateway HTTP API, payload v2):
//   POST   /storage/v1/uploads                       auth  -> { fileId, upload:{url,method,headers}, ... } presigned PUT, 5 min
//   GET    /storage/v1/files/{bucket}/{fileId}       auth  -> { url, expiresIn, size, contentType } presigned GET, 5 min
//   DELETE /storage/v1/files/{bucket}/{fileId}       auth  -> 204 (owner or admin)
//   GET    /storage/v1/public/{bucket}/{fileId}      none  -> 302 to a 5 min presigned GET (public-class buckets only)
import { randomUUID } from 'node:crypto';
import { presignUrl, signRequest, s3Target, credentialsFromEnv, EMPTY_SHA256 } from '../lib/sigv4.mjs';
import { bucketDef, objectKey, validateUpload, declaredExtension, normalizeType, BUCKET_ID_RE, FILE_ID_RE, UNOWNED } from '../lib/registry.mjs';
import { makeVerifier, adminChecker } from '../lib/verifiers.mjs';

const MAX_TTL = 300;
const json = (status, body, extra = {}) => ({ statusCode: status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }, body: JSON.stringify(body) });
const fail = (status, code, message) => json(status, { error: code, message });

/** Pure access decision. Owner may read/delete their own file; admins may do both; everyone else is denied. */
export function authorize({ action, def, identity, objectOwner, isAdmin }) {
  if (action === 'upload') return Boolean(def.uploadable && identity);
  if (!identity) return false;
  if (isAdmin(identity)) return true;
  return objectOwner != null && objectOwner !== UNOWNED && objectOwner === identity.owner;
}

export function createHandler({
  env = process.env,
  verifier = makeVerifier(env),
  fetchImpl = fetch,
  credentials = () => credentialsFromEnv(env),
  now = () => Date.now(),
  newId = randomUUID,
} = {}) {
  const bucket = env.STORAGE_BUCKET || 'meds-hub-storage-243894880675-us-east-1';
  const region = env.STORAGE_REGION || env.AWS_REGION || 'us-east-1';
  const configured = Number(env.URL_TTL_SECONDS);
  const ttl = Number.isInteger(configured) && configured >= 61 ? Math.min(configured, MAX_TTL) : MAX_TTL;
  const isAdmin = adminChecker(env.STORAGE_ADMIN_SUBJECTS);

  const head = async key => {
    const { host, path } = s3Target(bucket, region, key);
    const headers = signRequest({ method: 'HEAD', host, path, payloadHash: EMPTY_SHA256, region, credentials: credentials(), now: now() });
    const res = await fetchImpl(`https://${host}${path}`, { method: 'HEAD', headers, signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (res.status === 403) console.warn(JSON.stringify({ msg: 'storage-api s3 head 403', hint: 'missing object (no ListBucket) OR a KMS/IAM misconfiguration' }));
    if (res.status === 404 || res.status === 403) return null; // no ListBucket permission: missing objects answer 403
    if (!res.ok) throw new Error(`s3 head ${res.status}`);
    return { owner: res.headers.get('x-amz-meta-owner'), size: Number(res.headers.get('content-length')), contentType: res.headers.get('content-type') };
  };

  const presignGet = key => {
    const { host, path } = s3Target(bucket, region, key);
    return presignUrl({ method: 'GET', host, path, region, credentials: credentials(), now: now(), expiresIn: ttl }).url;
  };

  const parseFileRoute = event => {
    const { bucket: b, fileId } = event.pathParameters || {};
    const def = BUCKET_ID_RE.test(b || '') ? bucketDef(b) : null;
    if (!def) return { error: fail(404, 'unknown_bucket', 'Unknown bucket') };
    if (!FILE_ID_RE.test(fileId || '')) return { error: fail(400, 'bad_file_id', 'Invalid file id') };
    return { def, key: objectKey(def, fileId), fileId };
  };

  return async function handler(event) {
    try {
      const route = event.routeKey || `${event.requestContext?.http?.method} ${event.rawPath}`;

      if (route === 'GET /storage/v1/public/{bucket}/{fileId}') {
        const r = parseFileRoute(event);
        if (r.error) return r.error;
        if (r.def.read !== 'public') return fail(404, 'not_found', 'Not found'); // never reveal that a private object exists
        return { statusCode: 302, headers: { location: presignGet(r.key), 'cache-control': `public, max-age=${Math.max(0, Math.min(120, ttl - 60))}` }, body: '' };
      }

      const identity = await verifier(event.headers || {});
      if (!identity) return fail(401, 'unauthorized', 'Sign in first');

      if (route === 'POST /storage/v1/uploads') {
        let body;
        const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString() : event.body || '';
        try { body = raw.length > 4096 ? null : JSON.parse(raw); } catch { body = null; }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'bad_request', 'Invalid JSON body');
        const def = typeof body.bucket === 'string' && BUCKET_ID_RE.test(body.bucket) ? bucketDef(body.bucket) : null;
        if (!def) return fail(404, 'unknown_bucket', 'Unknown bucket');
        if (!authorize({ action: 'upload', def, identity, isAdmin })) return fail(403, 'forbidden', 'Uploads are not allowed for this bucket');
        const problem = validateUpload(def, { size: body.size, contentType: body.contentType, extension: declaredExtension(body) });
        if (problem) return fail(400, 'invalid_upload', problem);
        const fileId = newId();
        const contentType = normalizeType(body.contentType);
        const { host, path } = s3Target(bucket, region, objectKey(def, fileId));
        // Signed headers: the browser must send exactly these (content-length is set by fetch from the body), so S3 itself rejects
        // a different size, another type, or another owner tag.
        const signedHeaders = { 'content-length': String(body.size), 'content-type': contentType, 'x-amz-meta-owner': identity.owner };
        const { url } = presignUrl({ method: 'PUT', host, path, headers: signedHeaders, region, credentials: credentials(), now: now(), expiresIn: ttl });
        return json(200, {
          bucket: body.bucket, fileId, expiresIn: ttl, maxBytes: def.maxBytes,
          upload: { method: 'PUT', url, headers: { 'content-type': contentType, 'x-amz-meta-owner': identity.owner } },
        });
      }

      if (route === 'GET /storage/v1/files/{bucket}/{fileId}' || route === 'DELETE /storage/v1/files/{bucket}/{fileId}') {
        const r = parseFileRoute(event);
        if (r.error) return r.error;
        const meta = await head(r.key);
        const action = route.startsWith('GET') ? 'read' : 'delete';
        // Same answer for "missing" and "not yours", so ids cannot be probed.
        if (!meta || !authorize({ action, def: r.def, identity, objectOwner: meta.owner, isAdmin })) return fail(404, 'not_found', 'Not found');
        if (action === 'read') return json(200, { url: presignGet(r.key), expiresIn: ttl, size: meta.size, contentType: meta.contentType });
        const { host, path } = s3Target(bucket, region, r.key);
        const headers = signRequest({ method: 'DELETE', host, path, payloadHash: EMPTY_SHA256, region, credentials: credentials(), now: now() });
        const res = await fetchImpl(`https://${host}${path}`, { method: 'DELETE', headers, signal: AbortSignal.timeout(5000), redirect: 'error' });
        if (!res.ok) throw new Error(`s3 delete ${res.status}`);
        return { statusCode: 204, headers: { 'cache-control': 'no-store' }, body: '' };
      }

      return fail(404, 'not_found', 'Not found');
    } catch (error) {
      console.error(JSON.stringify({ msg: 'storage-api error', name: error?.name, message: String(error?.message || error).slice(0, 200) }));
      return fail(500, 'internal', 'Storage service error'); // never echo the exception
    }
  };
}

export const handler = createHandler();
