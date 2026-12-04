// Manual cross-check (not part of `npm test`, needs network): proves lib/sigv4.mjs signs byte-identically to aws-sdk v3.
//   mkdir /tmp/x && cd /tmp/x && npm i @aws-sdk/client-s3 @aws-sdk/s3-request-presigner && cp <repo>/infra/aws-storage/tools/sdk-crosscheck.mjs . && (adjust the lib import) && node sdk-crosscheck.mjs
// Uses the public AWS documentation example credentials only.
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { presignUrl, s3Target } from '../lib/sigv4.mjs';
const credentials = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', sessionToken: 'SESSIONTOKEN' };
const now = new Date('2026-12-27T01:02:03Z');
const client = new S3Client({ region: 'us-east-1', credentials });
const bucket = 'meds-hub-storage-243894880675-us-east-1', key = "rx/prescription-images/abc 123 é!'()*";
const { host, path } = s3Target(bucket, 'us-east-1', key);
const sig = u => new URL(u).searchParams.get('X-Amz-Signature');
// Re-sign with MY signer using exactly the extra query params the SDK added, then compare signatures.
const extra = u => Object.fromEntries([...new URL(u).searchParams].filter(([k]) => !k.startsWith('X-Amz-') || k === 'X-Amz-Content-Sha256').filter(([k]) => k !== 'X-Amz-Signature'));
const sdkGet = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 300, signingDate: now });
const mineGet = presignUrl({ method: 'GET', host, path, query: extra(sdkGet), region: 'us-east-1', credentials, now: now.getTime(), expiresIn: 300 });
console.log('GET identical signature to aws-sdk v3:', sig(sdkGet) === mineGet.signature);
const sdkPut = await getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentLength: 1234 }), { expiresIn: 300, signingDate: now });
const minePut = presignUrl({ method: 'PUT', host, path, headers: { 'content-length': '1234' }, query: extra(sdkPut), region: 'us-east-1', credentials, now: now.getTime(), expiresIn: 300 });
console.log('PUT (content-length signed) identical signature to aws-sdk v3:', sig(sdkPut) === minePut.signature);
console.log('sdk PUT signedHeaders =', new URL(sdkPut).searchParams.get('X-Amz-SignedHeaders'));
