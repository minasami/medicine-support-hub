import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BUCKETS, legacyPrefix } from '../lib/registry.mjs';

const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const json = f => JSON.parse(read(f));

test('bucket config: all four Block Public Access settings on', () => {
  assert.deepEqual(json('bucket-config/public-access-block.json'), { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true });
});

test('bucket policy: only Deny statements, TLS-only, no public grant', () => {
  const { Statement } = json('bucket-config/bucket-policy.json');
  assert.ok(Statement.length >= 2);
  for (const s of Statement) assert.equal(s.Effect, 'Deny', s.Sid);
  assert.ok(Statement.some(s => s.Sid === 'TlsOnly' && s.Condition.Bool['aws:SecureTransport'] === 'false'));
  assert.ok(!read('bucket-config/bucket-policy.json').includes('"Allow"'));
});

test('bucket CORS: exact origins only, no wildcard, no DELETE', () => {
  const [rule] = json('bucket-config/cors.json').CORSRules;
  for (const o of rule.AllowedOrigins) assert.match(o, /^https:\/\/[a-z0-9.-]+$/);
  assert.deepEqual(rule.AllowedMethods.sort(), ['GET', 'HEAD', 'PUT']);
  assert.ok(!rule.AllowedHeaders.includes('*'));
});

test('template: IAM object access covers exactly the registry prefixes (and nothing else)', () => {
  const t = read('template.yaml');
  const granted = [...new Set([...t.matchAll(/s3:::\$\{StorageBucketName\}\/([a-z]+)\/\*/g)].map(m => m[1]))].sort();
  const wanted = [...new Set([...Object.values(BUCKETS).map(b => b.prefix.split('/')[0])])].sort();
  assert.deepEqual(granted, wanted);
  assert.ok(!/s3:ListBucket|s3:\*|Action: '\*'|Resource: '\*'/.test(t));
  assert.equal(legacyPrefix('x').split('/')[0], 'legacy');
});

test('template: PutObject is separate and refuses server-side copies; public route has its own throttle', () => {
  const t = read('template.yaml');
  assert.match(t, /Action: s3:PutObject[\s\S]*?Condition: \{'Null': \{'s3:x-amz-copy-source': 'true'\}\}/);
  assert.match(t, /'GET \/storage\/v1\/public\/\{bucket\}\/\{fileId\}': \{ThrottlingBurstLimit: 50/);
});

test('template: no NAT gateway, VPC, CloudFront or other paid networking; API is throttled', () => {
  const t = read('template.yaml');
  for (const banned of ['AWS::EC2::NatGateway', 'AWS::EC2::VPC', 'AWS::CloudFront', 'AWS::RDS', 'AWS::KMS::Key', 'AWS::S3::Bucket']) assert.ok(!t.includes(banned), banned);
  assert.match(t, /ThrottlingBurstLimit: 20/);
  assert.match(t, /Runtime: nodejs22\.x/);
});

test('registry: prefixes are unique, end with a slash, never overlap, and public buckets are image-only', () => {
  const prefixes = Object.values(BUCKETS).map(b => b.prefix);
  assert.equal(new Set(prefixes).size, prefixes.length);
  for (const p of prefixes) { assert.match(p, /^[a-z-]+(\/[a-z0-9-]+)*\/$/i); }
  for (const a of prefixes) for (const b of prefixes) if (a !== b) assert.ok(!a.startsWith(b), `${a} overlaps ${b}`);
  for (const [id, b] of Object.entries(BUCKETS)) if (b.read === 'public') assert.ok(b.types.every(t => t.startsWith('image/')), id);
});
