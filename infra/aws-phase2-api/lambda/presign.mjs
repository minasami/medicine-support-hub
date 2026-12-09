// Presigned S3 PUT for prescription photos, without the AWS SDK.
//
// The API Lambda already runs with its role's credentials in the environment, so it can sign a single PUT URL with
// them: the browser uploads straight to S3 and the photo never passes through the API or its 100 KB body limit.
// Only the host header is signed and the payload is unsigned, so the browser is free to send the file as-is.
import { createHash, createHmac } from 'node:crypto';

const sha256 = v => createHash('sha256').update(v, 'utf8').digest('hex');
const hmac = (key, v) => createHmac('sha256', key).update(v, 'utf8').digest();
// RFC 3986: encodeURIComponent leaves !'()* alone, S3 does not.
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

const sign = (method, { bucket, key, region, accessKeyId, secretAccessKey, sessionToken, expires = 900, now = new Date() }) => {
  if (!bucket || !key || !region || !accessKeyId || !secretAccessKey) throw new Error('presign: missing configuration');
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const query = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  if (sessionToken) query['X-Amz-Security-Token'] = sessionToken;
  const canonicalQuery = Object.keys(query).sort().map(k => `${enc(k)}=${enc(query[k])}`).join('&');
  const canonicalUri = '/' + key.split('/').map(enc).join('/');
  const canonicalRequest = [method, canonicalUri, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, dateStamp), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');
  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
};

export const presignPut = opts => sign('PUT', opts);
/** A short-lived read link. Used to hand a reviewer or the claimant the document itself, never a public URL. */
export const presignGet = opts => sign('GET', opts);
