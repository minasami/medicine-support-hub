import test from 'node:test';
import assert from 'node:assert/strict';
import { presignUrl, signRequest, uriEncode, s3Target, sha256Hex, EMPTY_SHA256 } from '../lib/sigv4.mjs';

const credentials = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

test('presignUrl reproduces the AWS documentation S3 query-auth example signature', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
  const r = presignUrl({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', region: 'us-east-1', credentials, now: Date.parse('2013-05-24T00:00:00Z'), expiresIn: 86400 });
  assert.equal(r.signature, 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  assert.match(r.url, /X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9/);
});

test('signRequest reproduces the AWS documentation GET-object header example signature', () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html (GET Object with Range)
  const h = signRequest({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path: '/test.txt', headers: { range: 'bytes=0-9' }, payloadHash: EMPTY_SHA256, region: 'us-east-1', credentials, now: Date.parse('2013-05-24T00:00:00Z') });
  assert.match(h.authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  assert.equal(h.host, undefined);
});

test('signed headers are part of the presigned URL (client must send them unchanged)', () => {
  const r = presignUrl({ method: 'PUT', host: 'b.s3.us-east-1.amazonaws.com', path: '/k', headers: { 'content-length': '10', 'content-type': 'image/png', 'x-amz-meta-owner': 'u1' }, region: 'us-east-1', credentials, now: 0, expiresIn: 300 });
  assert.deepEqual(r.signedHeaders, ['content-length', 'content-type', 'host', 'x-amz-meta-owner']);
  const other = presignUrl({ method: 'PUT', host: 'b.s3.us-east-1.amazonaws.com', path: '/k', headers: { 'content-length': '11', 'content-type': 'image/png', 'x-amz-meta-owner': 'u1' }, region: 'us-east-1', credentials, now: 0, expiresIn: 300 });
  assert.notEqual(r.signature, other.signature);
});

test('session token is carried as a signed query parameter', () => {
  const r = presignUrl({ method: 'GET', host: 'b.s3.us-east-1.amazonaws.com', path: '/k', region: 'us-east-1', credentials: { ...credentials, sessionToken: 'TOKEN/+=' }, now: 0 });
  assert.match(r.url, /X-Amz-Security-Token=TOKEN%2F%2B%3D/);
});

test('expiry is bounded and uri encoding is RFC 3986', () => {
  assert.throws(() => presignUrl({ method: 'GET', host: 'h', path: '/', region: 'r', credentials, expiresIn: 0 }));
  assert.throws(() => presignUrl({ method: 'GET', host: 'h', path: '/', region: 'r', credentials, expiresIn: 604801 }));
  assert.equal(uriEncode("a b!'()*/é"), 'a%20b%21%27%28%29%2A%2F%C3%A9');
  assert.deepEqual(s3Target('my-bucket', 'us-east-1', 'rx/a b/ü'), { host: 'my-bucket.s3.us-east-1.amazonaws.com', path: '/rx/a%20b/%C3%BC' });
  assert.throws(() => s3Target('bad.bucket', 'us-east-1', 'k'));
  assert.equal(sha256Hex(''), EMPTY_SHA256);
});
