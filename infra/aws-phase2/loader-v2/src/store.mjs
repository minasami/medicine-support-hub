// Object stores with one tiny interface: put(key, bytes), get(key) -> Buffer|null, describe().
// Keys are relative ("appwrite-export/<runId>/manifest.json"); the S3 store writes them under the bucket root.
import fs from 'node:fs'; import path from 'node:path';

export const DEFAULT_BUCKET = 'meds-hub-storage-243894880675-us-east-1';
export const EXPORT_PREFIX = 'appwrite-export';

export function createLocalStore(root) {
  const abs = (k) => {
    const p = path.resolve(root, k);
    if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error(`key escapes store root: ${k}`);
    return p;
  };
  return {
    describe: () => `file://${path.resolve(root)}`,
    async put(key, body) {
      const p = abs(key); fs.mkdirSync(path.dirname(p), { recursive: true });
      const tmp = `${p}.tmp-${process.pid}`; fs.writeFileSync(tmp, body); fs.renameSync(tmp, p); // atomic replace
    },
    async get(key) { try { return fs.readFileSync(abs(key)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
  };
}

export async function createS3Store({ bucket = DEFAULT_BUCKET, region = 'us-east-1', client } = {}) {
  const s3 = await import('@aws-sdk/client-s3');
  const c = client || new s3.S3Client({ region });
  return {
    describe: () => `s3://${bucket}`,
    async put(key, body, contentType = 'application/octet-stream') {
      await c.send(new s3.PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: 'AES256' }));
    },
    async get(key) {
      try {
        const r = await c.send(new s3.GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await r.Body.transformToByteArray());
      } catch (e) {
        if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return null;
        throw e;
      }
    },
  };
}

// Writes go to every store (e.g. S3 + a local mirror of the state file); reads come from the first that has the key.
export function mirrorStores(primary, ...others) {
  return {
    describe: () => [primary, ...others].map((s) => s.describe()).join(' + '),
    async put(key, body, ct) { await primary.put(key, body, ct); for (const s of others) await s.put(key, body, ct); },
    async get(key) { for (const s of [primary, ...others]) { const b = await s.get(key); if (b) return b; } return null; },
  };
}

export const runPrefix = (runId) => `${EXPORT_PREFIX}/${runId}`;
export const chunkKey = (runId, collection, part) => `${runPrefix(runId)}/${collection}/part-${String(part).padStart(5, '0')}.ndjson.gz`;

export async function putJson(store, key, value) { await store.put(key, Buffer.from(JSON.stringify(value, null, 1) + '\n'), 'application/json'); }
export async function getJson(store, key) { const b = await store.get(key); return b ? JSON.parse(b.toString('utf8')) : null; }
