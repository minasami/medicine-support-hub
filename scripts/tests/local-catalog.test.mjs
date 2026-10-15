import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { publicRows, classifyCatalog, liveExclusionReason, pruneStaleAssets, publishCatalog as publishRaw, readPublishedSnapshot, splitRows, keyIdFor, signManifest,
  verifyManifestSignature, manifestSigningBytes } from '../publish-local-catalog.mjs';

// Test-only signing keys, generated per run. The production private key never appears in tests or CI logs.
function testKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { kid: keyIdFor(publicKey), pub: publicKey.export({ format: 'jwk' }).x,
    pem: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}
const KEY = testKey();
const OTHER = testKey();
const TRUSTED = new Map([[KEY.kid, KEY.pub]]);
const publishCatalog = (input, output, kind, options = {}) =>
  publishRaw(input, output, kind, { signingKey: KEY.pem, trustedKeys: TRUSTED, ...options });
import { applyCatalogDelta, validateSnapshot } from '../../apps/web/src/lib/local-catalog.ts';

// Unsigned dev publishing is only allowed in development; tests that need production set it explicitly.
process.env.NODE_ENV = 'development';
// Live exports always carry explicit visibility fields (the exporter fails otherwise).
const VISIBLE = { is_hidden: false, merged_into_id: null, merged_into_canonical_id: null, lifecycle_status: null, source_kind: null,
  $createdAt: '2026-07-22T18:59:30.547+00:00' };
const row = (id, extra = {}) => ({ canonical_id: id, name_en: `Medicine ${id}`, ...VISIBLE, ...extra });
test('public export excludes private fields and unpublished, hidden, merged and withdrawn rows', () => {
  const result = publicRows({ medicines: [row(1, { patient_email: 'private', notes: 'private', $permissions: ['private'] }),
    row(2, { lifecycle_status: 'pending_review' }), row(3, { is_hidden: true }),
    row(4, { merged_into_canonical_id: 1 }), row(5, { lifecycle_status: 'archived' })] });
  assert.equal(result.length, 1);
  assert.equal(result[0].patient_email, undefined);
  assert.equal(result[0].notes, undefined);
  assert.equal(result[0].$permissions, undefined);
  assert.equal(result[0].has_verified_dataset, false);
  assert.equal(result[0].id_source, 'static_dataset');
});
test('live visibility policy: explicit public only; missing or ambiguous values are excluded, missing keys fail', () => {
  const { rows, excluded } = classifyCatalog({ medicines: [
    row(1), row(2, { lifecycle_status: 'published', source_kind: 'user_contribution' }),
    row(3, { is_hidden: true }), row(4, { merged_into_id: 'med_1' }), row(5, { merged_into_canonical_id: 1 }),
    row(6, { lifecycle_status: 'withdrawn' }), row(7, { lifecycle_status: 'archived' }),
    row(8, { is_hidden: null, $createdAt: '2026-09-16T00:00:00Z' }), row(9, { lifecycle_status: null, source_kind: 'user_contribution' }),
    row(10, { lifecycle_status: 'pending_review' }), row(11, { name_en: '', name_ar: null }),
    row(12, { is_hidden: 'false' }),
    row(13, { is_hidden: null }), // legacy: created before the attribute existed
    row(14, { is_hidden: null, $createdAt: '2026-09-20T00:00:00Z' }), // null on a newer record is ambiguous
    row(15, { lifecycle_status: null, $createdAt: '2026-09-14T00:00:00Z' }), // null lifecycle after the field existed
    row(16, { is_hidden: null, $createdAt: null }),
  ] }, 'live_db');
  assert.deepEqual(rows.map(r => r.canonical_id), [1, 2, 13]);
  assert.deepEqual(Object.fromEntries(excluded.map(e => [e.canonical_id, e.reason])), {
    3: 'hidden', 4: 'merged', 5: 'merged', 6: 'withdrawn', 7: 'archived', 8: 'invalid_ambiguous_is_hidden',
    9: 'invalid_lifecycle_status', 10: 'invalid_lifecycle_status', 11: 'invalid_missing_name', 12: 'invalid_ambiguous_is_hidden',
    14: 'invalid_ambiguous_is_hidden', 15: 'invalid_lifecycle_status', 16: 'invalid_ambiguous_is_hidden' });
  const { is_hidden: _drop, ...noHidden } = row(13);
  assert.throws(() => classifyCatalog({ medicines: [row(1), noHidden] }, 'live_db'), /visibility must be explicit/);
  assert.throws(() => liveExclusionReason({ canonical_id: 1, name_en: 'x' }), /is_hidden/);
});
test('same-name records are kept as separate products (never auto-merged)', () => {
  const rows = publicRows({ medicines: [row(1, { name_en: 'Panadol 500mg' }), row(2, { name_en: 'Panadol 500mg' })] }, 'live_db');
  assert.deepEqual(rows.map(r => r.canonical_id), [1, 2]);
});
test('pruneStaleAssets keeps every file a retained publication references and removes the rest', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-prune-'));
  try {
    for (const f of ['snapshot-old-01-of-01.json', 'delta-a-b.json', 'snapshot-prev-01-of-01.json', 'snapshot-new-01-of-01.json', 'manifest.json', 'other.json']) fs.writeFileSync(path.join(dir, f), '{}');
    pruneStaleAssets(dir, { manifests: [{ assets: ['snapshot-new-01-of-01.json'] }, { assets: ['snapshot-prev-01-of-01.json'] }] });
    assert.deepEqual(fs.readdirSync(dir).sort(), ['manifest.json', 'other.json', 'snapshot-new-01-of-01.json', 'snapshot-prev-01-of-01.json']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('retention: an older manifest keeps working after a new publication; pieces outside the window are pruned', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-retention-'));
  const DAY = 24 * 60 * 60 * 1000;
  const t0 = Date.parse('2026-08-01T00:00:00Z');
  try {
    const input = path.join(dir, 'input.json');
    const output = path.join(dir, 'public');
    const source = Array.from({ length: 300 }, (_, i) => row(i + 1));
    const publishAt = (day, rename) => {
      if (rename) source[rename.index].name_en = rename.name;
      fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: new Date(t0 + day * DAY).toISOString() }));
      return publishCatalog(input, output, 'live_db', { maxPartBytes: 6000, now: t0 + day * DAY });
    };
    const assetsOf = m => [...m.snapshot.parts.map(p => p.url), m.delta?.url].filter(Boolean);
    const v1 = publishAt(0);
    const v2 = publishAt(1, { index: 0, name: 'Renamed once' });
    // Right after v2: a device still holding the signed v1 manifest downloads and verifies all of v1's pieces.
    for (const url of assetsOf(v1)) assert.ok(fs.existsSync(path.join(output, url)), `${url} kept after the next publication`);
    const client = await freshClient();
    await withFetch(serve(output, []), async () => {
      const old = await client.downloadSnapshotParts(v1, MANIFEST_URL);
      assert.equal(old.version, v1.version);
      assert.equal(sha(JSON.stringify(old)), v1.snapshot.sha256);
      assert.equal(old.medicines[0].name_en, 'Medicine 1');
    });
    assert.deepEqual(readPublishedSnapshot(output, v1).version, v1.version);
    // v3 published 40 days after v1: v1 is neither among the 2 newest nor within 30 days -> pruned.
    // v2 (the previous manifest) is kept even though it is also older than 30 days.
    const v3 = publishAt(40, { index: 1, name: 'Renamed twice' });
    for (const url of v1.snapshot.parts.map(p => p.url)) assert.equal(fs.existsSync(path.join(output, url)), false, `${url} pruned`);
    for (const url of [...assetsOf(v2), ...assetsOf(v3)]) assert.ok(fs.existsSync(path.join(output, url)), `${url} retained`);
    await withFetch(serve(output, []), async () => {
      assert.equal((await client.downloadSnapshotParts(v2, MANIFEST_URL)).version, v2.version);
      await assert.rejects(client.downloadSnapshotParts(v1, MANIFEST_URL), /404/);
    });
    const history = JSON.parse(fs.readFileSync(path.join(output, 'catalog-history.json'), 'utf8'));
    assert.deepEqual(history.manifests.map(e => e.version), [v3.version, v2.version]);
    assert.deepEqual(history.retention, { manifests: 2, days: 30 });
    // Several publications inside the 30-day window are all retained (not just the newest two).
    const v4 = publishAt(41, { index: 2, name: 'Renamed 4' });
    const v5 = publishAt(42, { index: 3, name: 'Renamed 5' });
    for (const m of [v3, v4, v5]) for (const url of m.snapshot.parts.map(p => p.url)) assert.ok(fs.existsSync(path.join(output, url)));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output, 'catalog-history.json'), 'utf8')).manifests.map(e => e.version),
      [v5.version, v4.version, v3.version]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('retention bootstraps from the manifest being replaced when no history file exists yet', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-bootstrap-'));
  try {
    const input = path.join(dir, 'input.json');
    const output = path.join(dir, 'public');
    fs.writeFileSync(input, JSON.stringify({ medicines: [row(1), row(2)], exported_at: '2026-09-01T00:00:00Z' }));
    const v1 = publishCatalog(input, output, 'live_db', { now: '2026-09-01T00:00:00Z' });
    fs.rmSync(path.join(output, 'catalog-history.json')); // as in a directory published by an older publisher
    fs.writeFileSync(input, JSON.stringify({ medicines: [row(1)], exported_at: '2026-09-02T00:00:00Z' }));
    const v2 = publishCatalog(input, output, 'live_db', { now: '2026-09-02T00:00:00Z' });
    for (const url of [...v1.snapshot.parts, ...v2.snapshot.parts].map(p => p.url)) assert.ok(fs.existsSync(path.join(output, url)), url);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('duplicate canonical IDs fail publication rather than silently remap products', () => {
  assert.throws(() => publicRows([row(1), row(1)]), /Duplicate/);
});
test('snapshot/delta roundtrip removes withdrawals and publishes verifiable assets', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
  try {
    const input = path.join(dir, 'input.json');
    const output = path.join(dir, 'public');
    const source = Array.from({ length: 30 }, (_, i) => row(i + 1));
    fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-27T00:00:00Z' }));
    const first = publishCatalog(input, output, 'live_db');
    const previous = readPublishedSnapshot(output, first);
    assert.equal(publishCatalog(input, output, 'live_db').version, first.version);
    source[0].name_en = 'Updated name';
    source[1].lifecycle_status = 'archived';
    fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-28T00:00:00Z' }));
    const next = publishCatalog(input, output, 'live_db');
    assert.ok(next.delta);
    const deltaBytes = fs.readFileSync(path.join(output, next.delta.url), 'utf8');
    assert.equal(createHash('sha256').update(deltaBytes).digest('hex'), next.delta.sha256);
    const applied = applyCatalogDelta(previous, JSON.parse(deltaBytes), next);
    assert.deepEqual(applied, readPublishedSnapshot(output, next));
    assert.equal(createHash('sha256').update(JSON.stringify(applied)).digest('hex'), next.snapshot.sha256);
    assert.equal(applied.medicines.some(r => r.canonical_id === 2), false);
    assert.equal(applied.medicines[0].name_en, 'Updated name');
    assert.throws(() => applyCatalogDelta({ ...previous, version: 'wrong' }, JSON.parse(deltaBytes), next), /mismatch/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('device rejects nonpublic rows and invalid IDs', () => {
  const snapshot = { schemaVersion: 1, version: 'v1', publishedAt: '2026-09-27T00:00:00Z', dataAsOf: null,
    medicines: [{ ...row(1), id_source: 'live_db' }] };
  assert.equal(validateSnapshot(snapshot), snapshot);
  assert.throws(() => validateSnapshot({ ...snapshot, medicines: [{ ...snapshot.medicines[0], is_hidden: true }] }));
  assert.throws(() => validateSnapshot({ ...snapshot, medicines: [{ ...snapshot.medicines[0], canonical_id: NaN }] }));
});
const sha = text => createHash('sha256').update(text).digest('hex');
const freshClient = async (trust = { keys: { [KEY.kid]: KEY.pub } }) => {
  const client = await import(`../../apps/web/src/lib/local-catalog.ts?test=${Date.now()}-${Math.random()}`);
  client.setCatalogTrustForTesting(trust);
  return client;
};
const MANIFEST_URL = 'https://localhost/data/catalog/manifest.json';
/** Serve a published output directory through a mocked fetch; `tamper` can alter or drop files. */
function serve(output, requests, tamper = {}) {
  return async url => {
    const name = decodeURIComponent(new URL(String(url), 'https://localhost').pathname.split('/').pop());
    requests.push(name);
    if (tamper[name] === 'missing') return new Response('not found', { status: 404 });
    const file = path.join(output, name);
    if (!fs.existsSync(file)) return new Response('not found', { status: 404 });
    let text = fs.readFileSync(file, 'utf8');
    if (typeof tamper[name] === 'function') text = tamper[name](text);
    return new Response(text);
  };
}
function publishSplit(count = 300, maxPartBytes = 6000, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-split-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(dir, 'public');
  const source = Array.from({ length: count }, (_, i) => row(i + 1, { name_ar: `دواء ${i + 1}`, strength: i % 2 ? '' : '500 mg',
    manufacturer: null, barcode: i % 3 ? undefined : `622${i}` }));
  fs.writeFileSync(input, JSON.stringify({ medicines: source, exported_at: '2026-09-27T00:00:00Z' }));
  const manifest = publishCatalog(input, output, 'live_db', { maxPartBytes, ...extra });
  return { dir, input, output, source, manifest };
}
async function withFetch(fetchImpl, fn) {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try { return await fn(); } finally { globalThis.fetch = oldFetch; }
}

test('publication splits the snapshot into checksummed pieces under the size limit and drops empty fields', () => {
  const { dir, output, source, manifest } = publishSplit();
  try {
    const parts = manifest.snapshot.parts;
    assert.ok(parts.length > 1, 'expected several pieces');
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(manifest.rowCount, source.length);
    let rows = 0;
    parts.forEach((part, index) => {
      const bytes = fs.readFileSync(path.join(output, part.url));
      assert.ok(bytes.length <= 6000, `${part.url} is ${bytes.length} bytes`);
      assert.equal(sha(bytes), part.sha256);
      const piece = JSON.parse(bytes);
      assert.equal(piece.part, index);
      assert.equal(piece.parts, parts.length);
      rows += piece.medicines.length;
    });
    assert.equal(rows, source.length);
    const reassembled = readPublishedSnapshot(output, manifest);
    assert.deepEqual(reassembled.medicines, publicRows({ medicines: source }, 'live_db'));
    assert.equal(sha(JSON.stringify(reassembled)), manifest.snapshot.sha256);
    const odd = reassembled.medicines.find(r => r.canonical_id === 2);
    assert.equal('strength' in odd, false);
    assert.equal('manufacturer' in odd, false);
    assert.equal(odd.name_ar, 'دواء 2');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('splitRows keeps order, balances pieces and refuses rows larger than a piece', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ canonical_id: i + 1, name_en: 'x'.repeat(50) }));
  const parts = splitRows(rows, { maxPartBytes: 20_000, targetPartBytes: 15_000 });
  assert.deepEqual(parts.flat(), rows);
  for (const part of parts) assert.ok(Buffer.byteLength(JSON.stringify(part)) <= 20_000);
  assert.throws(() => splitRows([{ canonical_id: 1, name_en: 'x'.repeat(5000) }], { maxPartBytes: 1000 }), /exceeds/);
});
test('device fetches all pieces, verifies them and reassembles the exact catalog; later reads stay local', async () => {
  const { dir, output, source, manifest } = publishSplit();
  const client = await freshClient();
  const requests = [];
  try {
    await withFetch(serve(output, requests), async () => {
      const results = await Promise.all([client.getLocalCatalog(), client.getLocalCatalog(), client.getLocalCatalog()]);
      assert.equal(results[0].version, manifest.version);
      assert.deepEqual(results[0].medicines, publicRows({ medicines: source }, 'live_db'));
      assert.equal(requests.length, 1 + manifest.snapshot.parts.length, 'one manifest plus each piece exactly once');
    });
    await withFetch(async () => { throw new Error('offline'); }, async () => {
      assert.equal((await client.getLocalCatalog()).version, manifest.version);
    });
    assert.equal(requests.some(url => url.includes('appwrite')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a piece checksum mismatch rejects the whole catalog so callers fall back to the cloud', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  const target = manifest.snapshot.parts[1].url;
  try {
    await withFetch(serve(output, [], { [target]: text => text.replace('Medicine', 'Medicina') }), async () => {
      await assert.rejects(client.getLocalCatalog(), /checksum/);
      assert.equal(await client.getLocalCatalogOrNull(), null);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a missing piece rejects the catalog (no partial data) and is not re-downloaded on every search', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  const target = manifest.snapshot.parts.at(-1).url;
  const requests = [];
  try {
    await withFetch(serve(output, requests, { [target]: 'missing' }), async () => {
      await assert.rejects(client.getLocalCatalog(), /404/);
      assert.ok(requests.includes(target));
      const after = requests.length;
      assert.equal(await client.getLocalCatalogOrNull(), null);
      assert.equal(requests.length, after, 'failure backoff avoids repeated downloads');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('downloadSnapshotParts rejects pieces reordered or taken from another version', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  try {
    const swapped = { ...manifest, snapshot: { ...manifest.snapshot, parts: [...manifest.snapshot.parts].reverse() } };
    await withFetch(serve(output, []), async () => {
      await assert.rejects(client.downloadSnapshotParts(swapped, 'https://localhost/data/catalog/manifest.json'), /belong/);
      await assert.rejects(client.downloadSnapshotParts({ ...manifest, snapshot: { ...manifest.snapshot, parts: [] } },
        'https://localhost/data/catalog/manifest.json'), /Invalid/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- Manifest signatures ----
test('publisher signs canonical manifest bytes with a trusted key id and refuses unusable keys', () => {
  const { dir, output, manifest } = publishSplit();
  try {
    assert.equal(manifest.signature.alg, 'Ed25519');
    assert.equal(manifest.signature.kid, KEY.kid);
    const onDisk = JSON.parse(fs.readFileSync(path.join(output, 'manifest.json'), 'utf8'));
    assert.equal(verifyManifestSignature(onDisk, TRUSTED), true);
    // Key order / whitespace do not matter: signing uses canonical bytes.
    const reordered = Object.fromEntries(Object.entries(onDisk).reverse());
    assert.deepEqual(manifestSigningBytes(reordered), manifestSigningBytes(onDisk));
    assert.equal(verifyManifestSignature({ ...onDisk, rowCount: onDisk.rowCount + 1 }, TRUSTED), false);
    assert.throws(() => signManifest({ ...onDisk }, OTHER.pem, TRUSTED), /not in apps\/web/);
    assert.throws(() => signManifest({ ...onDisk }, 'not a key', TRUSTED));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('publishing without a key fails unless explicit unsigned dev mode is requested', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-unsigned-'));
  const saved = { ...process.env };
  try {
    delete process.env.CATALOG_SIGNING_PRIVATE_KEY; delete process.env.CATALOG_UNSIGNED_DEV;
    const input = path.join(dir, 'input.json');
    fs.writeFileSync(input, JSON.stringify({ medicines: [row(1)] }));
    assert.throws(() => publishRaw(input, path.join(dir, 'a'), 'live_db'), /CATALOG_SIGNING_PRIVATE_KEY is required/);
    assert.equal(fs.existsSync(path.join(dir, 'a', 'manifest.json')), false);
    const dev = publishRaw(input, path.join(dir, 'b'), 'live_db', { unsignedDev: true });
    assert.deepEqual(dev.signature, { alg: 'none', mode: 'unsigned-dev' });
    process.env.VITE_LOCAL_CATALOG_ENABLED = 'true'; process.env.NODE_ENV = 'production';
    assert.throws(() => publishRaw(input, path.join(dir, 'c'), 'live_db', { unsignedDev: true }), /Unsigned dev catalogs are only allowed/);
    assert.throws(() => publishRaw(input, path.join(dir, 'd'), 'live_db', { signingKey: 'garbage', trustedKeys: TRUSTED }));
    assert.equal(fs.existsSync(path.join(dir, 'd', 'manifest.json')), false, 'failed signing publishes nothing');
  } finally { process.env = saved; fs.rmSync(dir, { recursive: true, force: true }); }
});
test('device accepts a validly signed manifest (WebCrypto Ed25519)', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  try {
    await withFetch(serve(output, []), async () => {
      assert.equal((await client.getLocalCatalog()).version, manifest.version);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a tampered manifest is rejected before any piece is fetched', async () => {
  const { dir, output } = publishSplit();
  const client = await freshClient();
  const requests = [];
  try {
    const tamper = { 'manifest.json': text => { const m = JSON.parse(text); m.dataAsOf = '2030-01-01T00:00:00Z'; return JSON.stringify(m); } };
    await withFetch(serve(output, requests, tamper), async () => {
      await assert.rejects(client.getLocalCatalog(), /signature invalid/);
      assert.deepEqual(requests, ['manifest.json'], 'no piece requested before the signature check');
      assert.equal(await client.getLocalCatalogOrNull(), null);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a tampered piece is rejected even with a valid signed manifest', async () => {
  const { dir, output, manifest } = publishSplit();
  const client = await freshClient();
  try {
    const target = manifest.snapshot.parts[0].url;
    await withFetch(serve(output, [], { [target]: text => text.replace('Medicine 1"', 'Medicine X"') }), async () => {
      await assert.rejects(client.getLocalCatalog(), /checksum/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a manifest signed by the wrong key under a trusted key id is rejected', async () => {
  const { dir, output } = publishSplit();
  const client = await freshClient({ keys: { [KEY.kid]: OTHER.pub } });
  try {
    await withFetch(serve(output, []), async () => {
      await assert.rejects(client.getLocalCatalog(), /signature invalid/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('an unknown key id is rejected and triggers the same backoff as a corrupt piece', async () => {
  const { dir, output } = publishSplit();
  const client = await freshClient({ keys: { [OTHER.kid]: OTHER.pub } });
  const requests = [];
  try {
    await withFetch(serve(output, requests), async () => {
      await assert.rejects(client.getLocalCatalog(), /unknown key id/);
      const after = requests.length;
      assert.equal(await client.getLocalCatalogOrNull(), null);
      assert.equal(requests.length, after, '5-minute backoff: no immediate re-download');
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('a missing signature is rejected in production mode; only explicit dev mode accepts unsigned', async () => {
  const { dir, output } = publishSplit(300, 6000, { signingKey: undefined, unsignedDev: true });
  try {
    const prod = await freshClient();
    await withFetch(serve(output, []), async () => {
      await assert.rejects(prod.getLocalCatalog(), /signature missing/);
    });
    const stripped = await freshClient();
    await withFetch(serve(output, [], { 'manifest.json': text => { const m = JSON.parse(text); delete m.signature; return JSON.stringify(m); } }), async () => {
      await assert.rejects(stripped.getLocalCatalog(), /signature missing/);
    });
    const dev = await freshClient({ keys: { [KEY.kid]: KEY.pub }, allowUnsignedDev: true });
    await withFetch(serve(output, []), async () => {
      assert.ok((await dev.getLocalCatalog()).medicines.length > 0);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('verification falls back to @noble/ed25519 when WebCrypto lacks Ed25519 (older WebViews)', async () => {
  const { dir, manifest } = publishSplit();
  const client = await freshClient();
  try {
    const unsupported = { importKey: async () => { throw new DOMException('Unrecognized name', 'NotSupportedError'); },
      verify: async () => { throw new Error('unreachable'); } };
    const b64 = t => new Uint8Array(Buffer.from(t, 'base64url'));
    const msg = new Uint8Array(manifestSigningBytes(manifest));
    const good = await client.verifyEd25519(b64(KEY.pub), b64(manifest.signature.sig), msg, unsupported);
    assert.deepEqual(good, { valid: true, via: 'noble' });
    const tampered = msg.slice(); tampered[tampered.length - 2] ^= 1;
    assert.deepEqual(await client.verifyEd25519(b64(KEY.pub), b64(manifest.signature.sig), tampered, unsupported), { valid: false, via: 'noble' });
    assert.deepEqual(await client.verifyEd25519(b64(OTHER.pub), b64(manifest.signature.sig), msg, unsupported), { valid: false, via: 'noble' });
    // With native support the WebCrypto result is used, and a native "false" is final.
    assert.deepEqual(await client.verifyEd25519(b64(KEY.pub), b64(manifest.signature.sig), msg), { valid: true, via: 'webcrypto' });
    assert.deepEqual(await client.verifyEd25519(b64(KEY.pub), b64(manifest.signature.sig), tampered), { valid: false, via: 'webcrypto' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- Appwrite database read guard ----
test('db guard: catalog collections never reach Appwrite; a 402 read-limit pauses other reads with a clear message', async () => {
  const guard = await import('../../apps/web/src/lib/appwrite-db-guard.ts');
  guard.resetCloudPauseForTesting();
  const calls = [];
  const proto = {
    async listDocuments(db, collection) { calls.push(collection);
      if (collection === 'user_profiles') { const e = new Error('Database reads limit for the current billing cycle has been exceeded.'); e.code = 402; e.type = 'limit_databases_reads_exceeded'; throw e; }
      return { documents: [], total: 0 }; },
    async getDocument(db, collection) { calls.push(collection); return { $id: 'x' }; },
  };
  guard.installAppwriteDbGuard(proto);
  for (const c of ['medicines', 'facets']) {
    await assert.rejects(proto.listDocuments('db', c), e => e.name === 'LocalCatalogOnlyError');
    await assert.rejects(proto.getDocument('db', c, 'id'), e => e.name === 'LocalCatalogOnlyError');
  }
  assert.deepEqual(calls, [], 'no network call for public catalog collections');
  // Company profiles are not in the on-device catalog: they are read from Appwrite.
  assert.deepEqual(await proto.listDocuments('db', 'company_profiles'), { documents: [], total: 0 });
  calls.length = 0;
  assert.deepEqual(await proto.listDocuments('db', 'orders'), { documents: [], total: 0 });
  await assert.rejects(proto.listDocuments('db', 'user_profiles'), e => e.name === 'CloudDataUnavailableError' && /temporarily unavailable/.test(e.message) && /غير متاحة/.test(e.message));
  const before = calls.length;
  await assert.rejects(proto.listDocuments('db', 'orders'), e => e.name === 'CloudDataUnavailableError');
  await assert.rejects(proto.getDocument('db', 'orders', 'id'), e => e.name === 'CloudDataUnavailableError');
  assert.equal(calls.length, before, 'breaker open: no further requests');
  assert.equal(guard.isCloudDataPaused(), true);
  assert.equal(guard.isCloudDataPaused(Date.now() + 31 * 60 * 1000), false, 'breaker closes after 30 minutes');
  guard.resetCloudPauseForTesting();
});

test('publisher uses the shared visibility policy module (same function the app uses); contribution-flow record missing lifecycle_status is excluded', async () => {
  const shared = await import('../../apps/web/src/lib/catalog-visibility-policy.mjs');
  assert.equal(liveExclusionReason, shared.liveExclusionReason, 'publisher re-exports the shared function, not a copy');
  // functions/processContribution "slim" fallback: no lifecycle_status / source_kind, created after the attribute existed.
  const slim = { canonical_id: 800012345, name_en: 'Contributed', name_ar: null, is_hidden: false, lifecycle_status: null,
    source_kind: null, merged_into_id: null, merged_into_canonical_id: null, $createdAt: '2026-09-20T10:00:00Z' };
  assert.equal(liveExclusionReason(slim), 'invalid_lifecycle_status');
});

test('placeholder active ingredients ("Active Ingredient") are not published; real ones are kept', () => {
  const rows = publicRows([
    { canonical_id: 1, name_en: 'PANADOL EXTRA', scientific_name: 'Active Ingredient' },
    { canonical_id: 2, name_en: 'PANADOL', scientific_name: 'PARACETAMOL(ACETAMINOPHEN)' },
    { canonical_id: 3, name_en: 'X', scientific_name: '  n/a ' },
  ]);
  assert.equal(rows.find(r => r.canonical_id === 1).scientific_name, undefined);
  assert.equal(rows.find(r => r.canonical_id === 2).scientific_name, 'PARACETAMOL(ACETAMINOPHEN)');
  assert.equal(rows.find(r => r.canonical_id === 3).scientific_name, undefined);
});

test('reviewed corrections: applied only while the source still matches; never re-publish excluded rows', () => {
  const fix = { canonical_id: 2, expect: { name_en: 'setavlon conc topical solution', code: 'M22852' }, set: { name_en: 'PARACETAMOL IV', category: 'x', is_hidden: false } };
  const base = [row(1), row(2, { name_en: 'setavlon conc topical solution', code: 'M22852' })];
  const a = classifyCatalog({ medicines: base }, 'live_db', { corrections: [fix] });
  const r2 = a.rows.find(r => r.canonical_id === 2);
  assert.equal(r2.name_en, 'PARACETAMOL IV'); assert.equal(r2.category, 'x');
  assert.equal('is_hidden' in r2, false, 'only published catalog fields can be set');
  assert.deepEqual(a.corrections.applied, [{ canonical_id: 2, fields: ['name_en', 'category'] }]);
  const priced = classifyCatalog({ medicines: [row(1), row(2, { name_en: 'setavlon conc topical solution', code: 'M22852', current_price_egp: 86 })] }, 'live_db',
    { corrections: [{ ...fix, expect: { ...fix.expect, current_price_egp: 86 }, set: { current_price_egp: null, name_en: 'X' } }] });
  assert.equal('current_price_egp' in priced.rows[1], false, 'null removes the field'); assert.equal(priced.rows[1].name_en, 'X');
  const fixedAtSource = classifyCatalog({ medicines: [row(1), row(2, { name_en: 'Fixed upstream', code: 'M22852' })] }, 'live_db', { corrections: [fix] });
  assert.equal(fixedAtSource.rows[1].name_en, 'Fixed upstream'); assert.equal(fixedAtSource.corrections.stale.length, 1);
  const hidden = classifyCatalog({ medicines: [row(1), row(2, { name_en: 'setavlon conc topical solution', code: 'M22852', is_hidden: true })] }, 'live_db', { corrections: [fix] });
  assert.equal(hidden.rows.length, 1, 'a correction never brings back an excluded record');
});

test('shipped correction for canonical 26884 matches the current signed snapshot record', async () => {
  const { loadCorrections } = await import('../publish-local-catalog.mjs');
  const c = loadCorrections().find(x => x.canonical_id === 26884);
  assert.ok(c && c.set.name_en.startsWith('PARACETAMOL-PHARCO B'));
  const dir = 'apps/web/public/data/catalog'; const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const rec = readPublishedSnapshot(dir, m).medicines.find(r => r.canonical_id === 26884);
  for (const [k, v] of Object.entries(c.expect)) assert.equal(rec[k], v, k);
  assert.equal(c.set.current_price_egp, null, 'the Setavlon price is removed, not replaced by a guess');
});
