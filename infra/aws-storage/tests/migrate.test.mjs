import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { run, parseArgs, checkDateGuard, backoff, ownerFromPermissions, estimateReads, NOT_BEFORE, EXIT, MigrationStop } from '../migrate/migrate-appwrite-files.mjs';

const AFTER = NOT_BEFORE + 3600_000;
const sha = b => createHash('sha256').update(b).digest('hex');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
const ENV = { APPWRITE_API_KEY: 'test-key-not-real', APPWRITE_ENDPOINT: 'https://aw.example/v1', APPWRITE_PROJECT: 'proj', AWS_ACCESS_KEY_ID: 'AKIAEXAMPLE', AWS_SECRET_ACCESS_KEY: 'secret', AWS_SESSION_TOKEN: 'tok' };

// Fake Appwrite (GET only) + fake S3 (PUT). Records every request.
function world({ buckets, throttle = {} }) {
  const log = [], s3 = new Map(), hits = {};
  const files = id => buckets[id]?.files || [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    log.push({ method: init.method, host: u.host, path: u.pathname });
    if (u.host === 'aw.example') {
      assert.equal(init.method, 'GET', 'Appwrite must only be read');
      assert.equal(init.headers['X-Appwrite-Key'], ENV.APPWRITE_API_KEY);
      const key = `${u.pathname}`; hits[key] = (hits[key] || 0) + 1;
      if (throttle[key] && hits[key] <= throttle[key].times) return new Response('limit', { status: throttle[key].status || 429, headers: throttle[key].retryAfter ? { 'retry-after': String(throttle[key].retryAfter) } : {} });
      const queries = u.searchParams.getAll('queries[]').map(s => JSON.parse(s));
      if (u.pathname === '/v1/storage/buckets') return Response.json({ total: Object.keys(buckets).length, buckets: Object.keys(buckets).map($id => ({ $id })) });
      let m = /^\/v1\/storage\/buckets\/([^/]+)\/files$/.exec(u.pathname);
      if (m) {
        if (!buckets[m[1]]) return new Response('{}', { status: 404 });
        const all = files(m[1]).slice().sort((a, b) => (a.$id < b.$id ? -1 : 1));
        const limit = queries.find(x => x.method === 'limit').values[0];
        const cur = queries.find(x => x.method === 'cursorAfter')?.values[0];
        const start = cur ? all.findIndex(f => f.$id === cur) + 1 : 0;
        return Response.json({ total: all.length, files: all.slice(start, start + limit).map(({ body, ...meta }) => ({ ...meta, sizeOriginal: body.length, name: 'Patient Name WhatsApp.jpg' })) });
      }
      m = /^\/v1\/storage\/buckets\/([^/]+)\/files\/([^/]+)\/download$/.exec(u.pathname);
      if (m) { const f = files(m[1]).find(x => x.$id === m[2]); return f ? new Response(f.body) : new Response('', { status: 404 }); }
      return new Response('?', { status: 400 });
    }
    // S3
    assert.equal(init.method, 'PUT');
    s3.set(decodeURIComponent(u.pathname.slice(1)), { body: Buffer.from(init.body), headers: init.headers });
    return new Response('', { status: 200 });
  };
  return { fetchImpl, log, s3, hits, appwriteCalls: () => log.filter(l => l.host === 'aw.example').length };
}
const file = (id, body, perms, mime = 'image/jpeg') => ({ $id: id, body: Buffer.from(body), mimeType: mime, $createdAt: '2026-09-13T10:00:00Z', $permissions: perms });
const rxPerms = u => [`read("user:${u}")`, `update("user:${u}")`, `delete("user:${u}")`];
const base = (dirs, extra = []) => ['--max-reads', '100', '--state-dir', dirs.state, '--out-dir', dirs.out, ...extra];

test('date guard blocks before 2026-12-27 02:00 Cairo and --override-date-guard lifts it', async () => {
  assert.throws(() => checkDateGuard(NOT_BEFORE - 1, false), e => e instanceof MigrationStop && e.exitCode === EXIT.USAGE);
  assert.doesNotThrow(() => checkDateGuard(NOT_BEFORE, false));
  assert.doesNotThrow(() => checkDateGuard(NOT_BEFORE - 1, true));
  assert.equal(new Date(NOT_BEFORE).toISOString(), '2026-12-27T00:00:00.000Z'); // = 02:00 Cairo (UTC+2)
  const w = world({ buckets: {} });
  await assert.rejects(run({ argv: base({ state: tmp(), out: tmp() }), env: ENV, fetchImpl: w.fetchImpl, now: () => NOT_BEFORE - 1000, log() {} }), /Refusing to run before/);
  assert.equal(w.appwriteCalls(), 0, 'no Appwrite request may happen before the guard date');
});

test('--print-plan works before the guard date and makes no network calls', async () => {
  const w = world({ buckets: {} }); const out = [];
  assert.equal(await run({ argv: ['--print-plan'], env: {}, fetchImpl: w.fetchImpl, now: () => 0, log: m => out.push(m) }), EXIT.OK);
  assert.equal(w.log.length, 0);
  assert.ok(out.some(l => l.includes('prescription-images') && l.includes('rx/prescription-images/')));
});

test('arguments: --max-reads is mandatory, API key required, unknown flags refused', async () => {
  const w = world({ buckets: {} });
  await assert.rejects(run({ argv: [], env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, log() {} }), /--max-reads/);
  await assert.rejects(run({ argv: ['--max-reads', '5'], env: { ...ENV, APPWRITE_API_KEY: '' }, fetchImpl: w.fetchImpl, now: () => AFTER, log() {} }), /APPWRITE_API_KEY/);
  assert.throws(() => parseArgs(['--nope']), /Unknown argument/);
  assert.throws(() => parseArgs(['--page-size', '101']));
  assert.equal(w.log.length, 0);
});

test('count-only run reads a handful of times, copies nothing and writes nothing to S3', async () => {
  const w = world({ buckets: { 'prescription-images': { files: [file('f1', 'aaa', rxPerms('u1')), file('f2', 'bbb', rxPerms('u2'))] } } });
  const dirs = { state: tmp(), out: tmp() }; const out = [];
  assert.equal(await run({ argv: base(dirs), env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, log: m => out.push(m) }), EXIT.OK);
  // 1 bucket list + 1 count for the one discovered bucket (registry-only buckets that do not exist cost no 404 reads)
  assert.equal(w.appwriteCalls(), 1 + 1);
  assert.equal(w.s3.size, 0);
  assert.ok(out.some(l => /Estimated remaining reads: 3 \(1 list pages \+ 2 downloads\)/.test(l)), out.join('\n'));
});

test('budget: aborts BEFORE copying when the estimate exceeds --max-reads', async () => {
  const many = Array.from({ length: 50 }, (_, i) => file(`f${String(i).padStart(2, '0')}`, 'x', rxPerms('u1')));
  const w = world({ buckets: { 'prescription-images': { files: many } } });
  const dirs = { state: tmp(), out: tmp() };
  const code = await run({ argv: ['--max-reads', '20', '--execute', '--state-dir', dirs.state, '--out-dir', dirs.out], env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, log() {} }).catch(e => e.exitCode);
  assert.equal(code, EXIT.BUDGET);
  assert.equal(w.s3.size, 0);
  assert.ok(w.appwriteCalls() <= 20);
});

test('execute: copies files with sha256 + owner metadata, preserves ids, manifest omits file names', async () => {
  const f1 = file('rxfile1', 'hello-rx', rxPerms('alice1')), f2 = file('rxfile2', 'second', ['read("any")'], 'image/png');
  const w = world({ buckets: { 'prescription-images': { files: [f1, f2] }, company_product_images: { files: [file('img1', 'pic', ['read("any")'])] }, brand_new_bucket: { files: [file('z1', 'zz', rxPerms('u9'))] } } });
  const dirs = { state: tmp(), out: tmp() };
  const code = await run({ argv: base(dirs, ['--execute']), env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, log() {} });
  assert.equal(code, EXIT.OK);
  const put1 = w.s3.get('rx/prescription-images/rxfile1');
  assert.deepEqual(put1.body, Buffer.from('hello-rx'));
  assert.equal(put1.headers['x-amz-meta-owner'], 'alice1');
  assert.equal(put1.headers['x-amz-meta-sha256'], sha('hello-rx'));
  assert.equal(put1.headers['x-amz-content-sha256'], sha('hello-rx'));
  assert.equal(put1.headers['content-type'], 'image/jpeg');
  assert.match(put1.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\//);
  assert.equal(w.s3.get('rx/prescription-images/rxfile2').headers['x-amz-meta-owner'], '_unowned'); // public-any perms name no owner
  assert.ok(w.s3.has('company/product-images/img1'));
  assert.ok(w.s3.has('legacy/brand_new_bucket/z1')); // bucket unknown to the registry, found by discovery
  const manifestText = fs.readFileSync(path.join(dirs.out, 'storage-manifest.json'), 'utf8');
  const manifest = JSON.parse(manifestText);
  assert.ok(!manifestText.includes('Patient Name'), 'original file names must not appear in the manifest');
  const m1 = manifest.files.find(f => f.fileId === 'rxfile1');
  assert.deepEqual({ size: m1.size, bytes: m1.bytes, sha256: m1.sha256, status: m1.status, key: m1.key, owner: m1.owner }, { size: 8, bytes: 8, sha256: sha('hello-rx'), status: 'migrated', key: 'rx/prescription-images/rxfile1', owner: 'alice1' });
  const bucket = manifest.buckets.find(b => b.bucket === 'prescription-images');
  assert.deepEqual({ t: bucket.appwriteTotal, m: bucket.migrated, f: bucket.failed, bytes: bucket.bytes }, { t: 2, m: 2, f: 0, bytes: 8 + 6 });
  const sumFile = fs.readFileSync(path.join(dirs.out, 'storage-manifest.json.sha256'), 'utf8');
  assert.equal(sumFile.split(' ')[0], sha(manifestText));
  assert.ok(!manifestText.includes(ENV.APPWRITE_API_KEY) && !manifestText.includes(ENV.AWS_SECRET_ACCESS_KEY));
  assert.ok(!fs.readFileSync(path.join(dirs.state, 'state.json'), 'utf8').includes(ENV.APPWRITE_API_KEY));
  assert.ok(w.log.filter(l => l.host === 'aw.example').every(l => l.method === 'GET'));
});

test('429: honours Retry-After, then succeeds; reads count every attempt', async () => {
  const w = world({ buckets: { 'prescription-images': { files: [file('f1', 'abc', rxPerms('u1'))] } }, throttle: { '/v1/storage/buckets/prescription-images/files/f1/download': { times: 2, retryAfter: 7 } } });
  const sleeps = [], dirs = { state: tmp(), out: tmp() };
  const code = await run({ argv: base(dirs, ['--execute', '--bucket', 'prescription-images']), env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, sleep: async ms => { sleeps.push(ms); }, log() {} });
  assert.equal(code, EXIT.OK);
  assert.deepEqual(sleeps, [7000, 7000]);
  assert.equal(w.hits['/v1/storage/buckets/prescription-images/files/f1/download'], 3);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dirs.out, 'storage-manifest.json'), 'utf8')).reads.reads, 1 + 1 + 3); // count + list + 3 download attempts
});

test('429 that never clears: stops with RATE_LIMITED, keeps state, and a later run resumes without re-copying', async () => {
  const buckets = { 'prescription-images': { files: [file('a1', 'one', rxPerms('u1')), file('a2', 'two', rxPerms('u1')), file('a3', 'three', rxPerms('u1'))] } };
  const dl2 = '/v1/storage/buckets/prescription-images/files/a2/download';
  const w1 = world({ buckets, throttle: { [dl2]: { times: 999 } } });
  const dirs = { state: tmp(), out: tmp() }; const sleeps = [];
  const args = base(dirs, ['--execute', '--bucket', 'prescription-images', '--max-retries', '3']);
  const code1 = await run({ argv: args, env: ENV, fetchImpl: w1.fetchImpl, now: () => AFTER, sleep: async ms => { sleeps.push(ms); }, random: () => 0.5, log() {} });
  assert.equal(code1, EXIT.RATE_LIMITED);
  assert.deepEqual(sleeps, [1000, 2000, 4000]); // exponential backoff (jitter factor 1.0 at random=0.5)
  assert.deepEqual([...w1.s3.keys()], ['rx/prescription-images/a1']);
  const partial = JSON.parse(fs.readFileSync(path.join(dirs.out, 'storage-manifest.json'), 'utf8'));
  assert.deepEqual(partial.files.map(f => f.status), ['migrated', 'pending', 'pending']);

  const w2 = world({ buckets });
  const code2 = await run({ argv: args, env: ENV, fetchImpl: w2.fetchImpl, now: () => AFTER, sleep: async () => {}, log() {} });
  assert.equal(code2, EXIT.OK);
  assert.deepEqual([...w2.s3.keys()].sort(), ['rx/prescription-images/a2', 'rx/prescription-images/a3']); // a1 not copied again
  assert.equal(w2.hits['/v1/storage/buckets/prescription-images/files/a1/download'], undefined);
  assert.equal(w2.hits['/v1/storage/buckets/prescription-images/files'], undefined); // counted + listed on the first run: not re-read
  const final = JSON.parse(fs.readFileSync(path.join(dirs.out, 'storage-manifest.json'), 'utf8'));
  assert.equal(final.files.filter(f => f.status === 'migrated').length, 3);
});

test('budget exhausted mid-copy (retries eat reads): exit BUDGET, state kept, resume with a bigger budget finishes', async () => {
  const buckets = { 'prescription-images': { files: ['b1', 'b2', 'b3', 'b4'].map(id => file(id, id, rxPerms('u1'))) } };
  const dirs = { state: tmp(), out: tmp() };
  const dl = '/v1/storage/buckets/prescription-images/files/b4/download';
  // estimate = 1 count + 1 list + 4 downloads = 6 <= 6, but the 429 retry on b4 needs a 7th read
  const w1 = world({ buckets, throttle: { [dl]: { times: 1, retryAfter: 1 } } });
  const common = ['--execute', '--bucket', 'prescription-images', '--state-dir', dirs.state, '--out-dir', dirs.out];
  const code1 = await run({ argv: ['--max-reads', '6', ...common], env: ENV, fetchImpl: w1.fetchImpl, now: () => AFTER, sleep: async () => {}, log() {} });
  assert.equal(code1, EXIT.BUDGET);
  assert.equal(w1.appwriteCalls(), 6, 'never exceeds the budget');
  assert.deepEqual([...w1.s3.keys()].sort(), ['rx/prescription-images/b1', 'rx/prescription-images/b2', 'rx/prescription-images/b3']);
  const w2 = world({ buckets });
  const code2 = await run({ argv: ['--max-reads', '10', ...common], env: ENV, fetchImpl: w2.fetchImpl, now: () => AFTER, sleep: async () => {}, log() {} });
  assert.equal(code2, EXIT.OK);
  assert.deepEqual([...w2.s3.keys()].sort(), ['rx/prescription-images/b4']);
  assert.equal(w2.appwriteCalls(), 1, 'only the one remaining download is read');
});

test('S3 failure is recorded per file; exit ERROR; re-run retries only the failed file', async () => {
  const buckets = { 'prescription-images': { files: [file('c1', 'one', rxPerms('u1')), file('c2', 'two', rxPerms('u1'))] } };
  const dirs = { state: tmp(), out: tmp() };
  const w = world({ buckets });
  let failNext = true;
  const fetchImpl = async (url, init) => (new URL(url).host !== 'aw.example' && init.method === 'PUT' && new URL(url).pathname.endsWith('/c1') && failNext ? (failNext = false, new Response('denied', { status: 403 })) : w.fetchImpl(url, init));
  const args = base(dirs, ['--execute', '--bucket', 'prescription-images']);
  assert.equal(await run({ argv: args, env: ENV, fetchImpl, now: () => AFTER, log() {} }), EXIT.ERROR);
  const m = JSON.parse(fs.readFileSync(path.join(dirs.out, 'storage-manifest.json'), 'utf8'));
  assert.equal(m.files.find(f => f.fileId === 'c1').error, 'S3 PUT failed with HTTP 403');
  assert.equal(await run({ argv: args, env: ENV, fetchImpl, now: () => AFTER, log() {} }), EXIT.OK);
  assert.deepEqual([...w.s3.keys()].sort(), ['rx/prescription-images/c1', 'rx/prescription-images/c2']);
});

test('size mismatch between Appwrite metadata and the download is never uploaded', async () => {
  const bad = file('d1', 'abcdef', rxPerms('u1'));
  const w = world({ buckets: { 'prescription-images': { files: [bad] } } });
  const inner = w.fetchImpl;
  const fetchImpl = async (url, init) => (String(url).endsWith('/d1/download') ? new Response('abc') : inner(url, init));
  const dirs = { state: tmp(), out: tmp() };
  const code = await run({ argv: base(dirs, ['--execute', '--bucket', 'prescription-images']), env: ENV, fetchImpl, now: () => AFTER, log() {} });
  assert.equal(code, EXIT.ERROR);
  assert.equal(w.s3.size, 0);
});

test('helpers: backoff, owner derivation, estimate', () => {
  assert.equal(backoff(0, '3'), 3000);
  assert.equal(backoff(0, '9999'), 120_000);
  assert.equal(backoff(10, null, () => 0.5), 60_000);
  assert.equal(ownerFromPermissions(rxPerms('u1')), 'u1');
  assert.equal(ownerFromPermissions(['read("user:u1")', 'read("team:reviewers")']), '_unowned', 'read-only users must not become owners (owners can delete)');
  assert.equal(ownerFromPermissions(['read("user:u1")', 'update("user:u1")']), '_unowned');
  assert.equal(ownerFromPermissions(['write("user:u1")']), 'u1');
  assert.equal(ownerFromPermissions(['read("user:u1")', 'delete("user:u2")']), 'u2');
  assert.equal(ownerFromPermissions(['delete("user:u1")', 'delete("user:u2")']), '_unowned');
  assert.equal(ownerFromPermissions(['read("any")']), '_unowned');
  assert.equal(ownerFromPermissions([]), '_unowned');
  assert.equal(ownerFromPermissions(['delete("user:../x")']), '_unowned');
  assert.deepEqual(estimateReads([{ status: 'ok', total: 250, files: {}, listComplete: false }, { status: 'absent', total: 0 }], 100), { listing: 3, downloads: 250, total: 253 });
  assert.deepEqual(estimateReads([{ status: 'ok', total: 2, listComplete: true, files: { a: { done: {} }, b: {} } }], 100), { listing: 0, downloads: 1, total: 1 });
});

test('discovery is authoritative: registry-only buckets are not probed, and resume does not discover again', async () => {
  const w = world({ buckets: { company_documents: { files: [file('l1', 'logo', ['read("any")'], 'image/png')] } } });
  const dirs = { state: tmp(), out: tmp() };
  assert.equal(await run({ argv: base(dirs), env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, log() {} }), EXIT.OK);
  assert.deepEqual(w.log.map(l => l.path), ['/v1/storage/buckets', '/v1/storage/buckets/company_documents/files']);
  const w2 = world({ buckets: { company_documents: { files: [file('l1', 'logo', ['read("any")'], 'image/png')] } } });
  assert.equal(await run({ argv: base(dirs, ['--execute']), env: ENV, fetchImpl: w2.fetchImpl, now: () => AFTER, log() {} }), EXIT.OK);
  assert.equal(w2.hits['/v1/storage/buckets'], undefined, 'bucket list is not read again');
  assert.deepEqual([...w2.s3.keys()], ['company/documents/l1']);
});

test('--bucket limits estimate, listing and copying even when state.json already knows other buckets', async () => {
  const buckets = { company_documents: { files: [file('d1', 'doc', rxPerms('u1'), 'image/png')] }, medical_documents: { files: [file('m1', 'med', rxPerms('u2'), 'application/pdf')] } };
  const dirs = { state: tmp(), out: tmp() };
  const w1 = world({ buckets });
  await run({ argv: base(dirs), env: ENV, fetchImpl: w1.fetchImpl, now: () => AFTER, log() {} }); // count both
  const w2 = world({ buckets });
  assert.equal(await run({ argv: base(dirs, ['--execute', '--bucket', 'company_documents']), env: ENV, fetchImpl: w2.fetchImpl, now: () => AFTER, log() {} }), EXIT.OK);
  assert.deepEqual([...w2.s3.keys()], ['company/documents/d1']);
  assert.ok(!w2.log.some(l => l.path.includes('medical_documents')));
});

test('empty bucket costs only the count read; exact multiples of the page size need no extra empty page', async () => {
  const mk = n => Array.from({ length: n }, (_, i) => file(`p${String(i).padStart(2, '0')}`, 'x', rxPerms('u1')));
  const w = world({ buckets: { company_documents: { files: [] }, medical_documents: { files: mk(4) } } });
  const dirs = { state: tmp(), out: tmp() };
  const out = [];
  const code = await run({ argv: base(dirs, ['--execute', '--page-size', '2']), env: ENV, fetchImpl: w.fetchImpl, now: () => AFTER, log: m => out.push(m) });
  assert.equal(code, EXIT.OK);
  // list buckets (1) + 2 counts + medical: 2 list pages (4 files / 2, no third empty page) + 4 downloads
  assert.equal(w.appwriteCalls(), 1 + 2 + 2 + 4);
  assert.ok(out.some(l => /Estimated remaining reads: 6 \(2 list pages \+ 4 downloads\)/.test(l)), out.join('\n'));
});

test('a download that 404s (deleted after listing) is recorded and the run continues', async () => {
  const buckets = { company_documents: { files: [file('g1', 'one', rxPerms('u1'), 'image/png'), file('g2', 'two', rxPerms('u1'), 'image/png')] } };
  const w = world({ buckets, throttle: {} });
  const inner = w.fetchImpl;
  const fetchImpl = async (url, init) => (String(url).endsWith('/g1/download') ? new Response('gone', { status: 404 }) : inner(url, init));
  const dirs = { state: tmp(), out: tmp() };
  assert.equal(await run({ argv: base(dirs, ['--execute']), env: ENV, fetchImpl, now: () => AFTER, log() {} }), EXIT.ERROR);
  assert.deepEqual([...w.s3.keys()], ['company/documents/g2']);
  const m = JSON.parse(fs.readFileSync(path.join(dirs.out, 'storage-manifest.json'), 'utf8'));
  assert.equal(m.files.find(f => f.fileId === 'g1').error, 'Appwrite download failed with HTTP 404');
});

test('a body that drops mid-download is retried like a network error', async () => {
  const buckets = { company_documents: { files: [file('h1', 'payload', rxPerms('u1'), 'image/png')] } };
  const w = world({ buckets });
  const inner = w.fetchImpl; let dropped = 0;
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/h1/download') && dropped++ === 0) return { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => { throw new Error('socket hang up'); } };
    return inner(url, init);
  };
  const dirs = { state: tmp(), out: tmp() };
  const sleeps = [];
  assert.equal(await run({ argv: base(dirs, ['--execute']), env: ENV, fetchImpl, now: () => AFTER, sleep: async ms => sleeps.push(ms), random: () => 0.5, log() {} }), EXIT.OK);
  assert.deepEqual(sleeps, [1000]);
  assert.deepEqual(w.s3.get('company/documents/h1').body, Buffer.from('payload'));
});

test('S3 5xx / network errors are retried without re-reading Appwrite; a 403 is not retried', async () => {
  const buckets = { company_documents: { files: [file('s1', 'abc', rxPerms('u1'), 'image/png'), file('s2', 'def', rxPerms('u1'), 'image/png')] } };
  const w = world({ buckets });
  const inner = w.fetchImpl; const attempts = {};
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    if (u.host !== 'aw.example') {
      attempts[u.pathname] = (attempts[u.pathname] || 0) + 1;
      if (u.pathname.endsWith('/s1') && attempts[u.pathname] === 1) return new Response('', { status: 503 });
      if (u.pathname.endsWith('/s1') && attempts[u.pathname] === 2) throw new TypeError('fetch failed');
      if (u.pathname.endsWith('/s2')) return new Response('', { status: 403 });
    }
    return inner(url, init);
  };
  const dirs = { state: tmp(), out: tmp() };
  assert.equal(await run({ argv: base(dirs, ['--execute']), env: ENV, fetchImpl, now: () => AFTER, sleep: async () => {}, log() {} }), EXIT.ERROR);
  assert.equal(attempts['/company/documents/s1'], 3);
  assert.equal(attempts['/company/documents/s2'], 1);
  assert.equal(w.hits['/v1/storage/buckets/company_documents/files/s1/download'], 1, 'Appwrite is read once per file');
  assert.ok(w.s3.has('company/documents/s1'));
});

test('argument validation and HTTP-date Retry-After', () => {
  assert.throws(() => parseArgs(['--max-retries', 'abc']), /--max-retries/);
  assert.throws(() => parseArgs(['--max-file-bytes', 'NaN']), /--max-file-bytes/);
  const future = new Date(Date.now() + 10_000).toUTCString();
  const ms = backoff(0, future);
  assert.ok(ms > 7000 && ms <= 10_000, String(ms));
});
