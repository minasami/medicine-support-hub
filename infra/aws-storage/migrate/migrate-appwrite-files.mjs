#!/usr/bin/env node
// Appwrite Storage -> S3 file migration. RUN ONLY AFTER 2026-12-27 02:00 Cairo (Appwrite Education cap resets); see README.
//
//   node migrate-appwrite-files.mjs --print-plan                        # offline: registry + read-budget formula, no network
//   node migrate-appwrite-files.mjs --max-reads 400                     # COUNT reads only (discover buckets + 1 list read per bucket), stop
//   node migrate-appwrite-files.mjs --max-reads 400 --execute           # count, check the budget, then copy (resumable)
//
// Appwrite is only read (GET). Needs APPWRITE_API_KEY (scope files.read + buckets.read; never printed). Execute also needs
// AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (/ AWS_SESSION_TOKEN) with s3:PutObject (+ kms:GenerateDataKey) on the bucket.
// Run it from a machine that can reach S3 us-east-1 (a GitHub runner or a desktop; the agent box cannot).
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signRequest, s3Target, credentialsFromEnv, sha256Hex } from '../lib/sigv4.mjs';
import { BUCKETS, legacyPrefix, OWNER_RE, FILE_ID_RE, BUCKET_ID_RE, UNOWNED } from '../lib/registry.mjs';

// 2026-12-27 02:00 Africa/Cairo is UTC+2 in December => 00:00 UTC.
export const NOT_BEFORE = Date.parse('2026-12-27T00:00:00Z');
export const EXIT = { OK: 0, ERROR: 1, USAGE: 2, RATE_LIMITED: 3, BUDGET: 4 };
const DEFAULT_BUCKET = 'meds-hub-storage-243894880675-us-east-1';

export class MigrationStop extends Error { constructor(code, message) { super(message); this.exitCode = code; } }

export function parseArgs(argv) {
  const o = { execute: false, printPlan: false, discover: true, pageSize: 100, maxFileBytes: 200 * 1024 * 1024, stateDir: './storage-migration-state', outDir: './storage-migration-out', s3Bucket: DEFAULT_BUCKET, region: 'us-east-1', buckets: null, maxReads: null, override: false, maxRetries: 6 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (i + 1 >= argv.length) throw new MigrationStop(EXIT.USAGE, `${a} needs a value`); return argv[++i]; };
    if (a === '--execute') o.execute = true;
    else if (a === '--print-plan') o.printPlan = true;
    else if (a === '--no-discover') o.discover = false;
    else if (a === '--override-date-guard') o.override = true;
    else if (a === '--max-reads') o.maxReads = Number(next());
    else if (a === '--page-size') o.pageSize = Number(next());
    else if (a === '--max-file-bytes') o.maxFileBytes = Number(next());
    else if (a === '--state-dir') o.stateDir = next();
    else if (a === '--out-dir') o.outDir = next();
    else if (a === '--s3-bucket') o.s3Bucket = next();
    else if (a === '--region') o.region = next();
    else if (a === '--max-retries') o.maxRetries = Number(next());
    else if (a === '--bucket') o.buckets = next().split(',').map(s => s.trim()).filter(Boolean);
    else throw new MigrationStop(EXIT.USAGE, `Unknown argument ${a}`);
  }
  if (!Number.isInteger(o.pageSize) || o.pageSize < 1 || o.pageSize > 100) throw new MigrationStop(EXIT.USAGE, '--page-size must be 1..100');
  if (!Number.isInteger(o.maxRetries) || o.maxRetries < 0 || o.maxRetries > 20) throw new MigrationStop(EXIT.USAGE, '--max-retries must be 0..20');
  if (!Number.isFinite(o.maxFileBytes) || o.maxFileBytes < 1) throw new MigrationStop(EXIT.USAGE, '--max-file-bytes must be a positive number');
  return o;
}

export function checkDateGuard(now, override) {
  if (now >= NOT_BEFORE) return;
  if (override) return;
  throw new MigrationStop(EXIT.USAGE, `Refusing to run before ${new Date(NOT_BEFORE).toISOString()} (2026-12-27 02:00 Cairo): Appwrite reads are capped until then. ` +
    'Use --print-plan for an offline plan, or pass --override-date-guard only if the owner approved it.');
}

const q = o => 'queries[]=' + encodeURIComponent(JSON.stringify(o));

/** Appwrite GET client: counts EVERY request attempt, honours 429/5xx with Retry-After or exponential backoff + jitter. */
export function makeAppwrite({ endpoint, project, apiKey, fetchImpl, sleep, maxReads, maxRetries, log, random = Math.random }) {
  const counter = { reads: 0, throttled: 0 };
  async function get(pathAndQuery, { binary = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      if (counter.reads >= maxReads) throw new MigrationStop(EXIT.BUDGET, `read budget of ${maxReads} reached; state saved, raise --max-reads to continue`);
      counter.reads++;
      let res;
      try {
        res = await fetchImpl(`${endpoint}${pathAndQuery}`, { method: 'GET', headers: { 'X-Appwrite-Project': project, 'X-Appwrite-Key': apiKey, accept: binary ? '*/*' : 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(binary ? 120_000 : 30_000) });
        if (res.ok) return binary ? Buffer.from(await res.arrayBuffer()) : await res.json(); // a dropped body is retried like a network error
      } catch (e) {
        if (attempt >= maxRetries) throw new MigrationStop(EXIT.RATE_LIMITED, `network error after ${attempt + 1} attempts: ${e?.message || e}`);
        await sleep(backoff(attempt, null, random));
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        counter.throttled += res.status === 429 ? 1 : 0;
        if (attempt >= maxRetries) throw new MigrationStop(EXIT.RATE_LIMITED, `HTTP ${res.status} persisted after ${attempt + 1} attempts; stopping so the cycle cap is not hammered. Resume later with the same --state-dir.`);
        const wait = backoff(attempt, res.headers.get('retry-after'), random);
        log(`HTTP ${res.status} on ${pathAndQuery.split('?')[0]}; waiting ${Math.round(wait)} ms (attempt ${attempt + 1}/${maxRetries})`);
        await sleep(wait);
        continue;
      }
      const err = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; // body is deliberately not echoed
    }
  }
  return { get, counter };
}

export function backoff(attempt, retryAfter, random = Math.random) {
  let ra = Number(retryAfter);
  if (retryAfter && !Number.isFinite(ra)) ra = (Date.parse(retryAfter) - Date.now()) / 1000; // HTTP-date form
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra, 120) * 1000;
  return Math.min(60_000, 1000 * 2 ** attempt) * (0.75 + random() * 0.5);
}

/**
 * Owner = the single user holding delete("user:X") (or write("user:X")). Owners may read AND delete on S3, so a user who only had
 * read access (e.g. a claim proof after the workspace function re-stamped it) must NOT become an owner: such files are
 * _unowned (admin-only) and the manifest keeps the original permissions so the ACL can be rebuilt.
 */
export function ownerFromPermissions(perms = []) {
  const users = (verb) => [...new Set(perms.map(p => new RegExp(`^${verb}\\("user:([^"]+)"\\)$`).exec(p)?.[1]).filter(Boolean))];
  const deleters = [...new Set([...users('delete'), ...users('write')])];
  return deleters.length === 1 && OWNER_RE.test(deleters[0]) ? deleters[0] : UNOWNED;
}

export const prefixFor = bucketId => (Object.hasOwn(BUCKETS, bucketId) ? BUCKETS[bucketId].prefix : legacyPrefix(bucketId));

export function estimateReads(buckets, pageSize) {
  let listing = 0, downloads = 0;
  for (const b of buckets) {
    if (b.status !== 'ok') continue;
    const remaining = Object.values(b.files || {}).filter(f => !f.done).length;
    const toList = b.listComplete ? 0 : Math.max(0, b.total - Object.keys(b.files || {}).length);
    listing += Math.ceil(toList / pageSize);
    downloads += b.listComplete ? remaining : remaining + toList;
  }
  return { listing, downloads, total: listing + downloads };
}

const atomicWrite = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file); };

/** S3 PUT with SigV4 payload hash (S3 verifies the bytes). Retries transient 5xx/network errors; S3 traffic is not an Appwrite read. */
async function putObject({ fetchImpl, sleep, random, opts, credentials, now, key, body, sha256, contentType, owner, bucketId }) {
  const { host, path: p } = s3Target(opts.s3Bucket, opts.region, key);
  let last = 'unknown error';
  for (let attempt = 0; attempt < 4; attempt++) {
    const headers = signRequest({
      method: 'PUT', host, path: p, payloadHash: sha256, region: opts.region, credentials, now: now(),
      headers: { 'content-type': contentType || 'application/octet-stream', 'x-amz-meta-owner': owner, 'x-amz-meta-sha256': sha256, 'x-amz-meta-appwrite-bucket': bucketId },
    });
    try {
      const res = await fetchImpl(`https://${host}${p}`, { method: 'PUT', headers, body, redirect: 'error', signal: AbortSignal.timeout(120_000) });
      if (res.ok) return { ok: true };
      last = `S3 PUT failed with HTTP ${res.status}`;
      if (res.status < 500 && res.status !== 429 && res.status !== 408) return { error: last };
    } catch (e) { last = `S3 PUT network error: ${e?.name || 'error'}`; }
    if (attempt < 3) await sleep(backoff(attempt, null, random));
  }
  return { error: last };
}

export async function run({ argv, env = process.env, fetchImpl = fetch, now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), log = console.log, random = Math.random }) {
  const opts = parseArgs(argv);

  if (opts.printPlan) {
    log('Appwrite bucket -> S3 key prefix (registry; live bucket list is discovered at run time):');
    for (const [id, d] of Object.entries(BUCKETS)) log(`  ${id.padEnd(24)} -> s3://${opts.s3Bucket}/${d.prefix}  [read=${d.read}${d.holdOnAppwrite ? `, web keeps it on Appwrite until opted in (${d.holdOnAppwrite})` : ''}]`);
    log('Unknown buckets found by discovery -> legacy/<bucketId>/ (admin/owner-only).');
    log('Read budget (counted BEFORE copying): 1 (bucket list) + 1 per bucket (count) + ceil(files/pageSize) list pages + 1 download per file.');
    log('Appwrite is only read with GET; nothing is written to Appwrite. Guard: not before ' + new Date(NOT_BEFORE).toISOString() + ' (override: --override-date-guard).');
    return EXIT.OK;
  }

  checkDateGuard(now(), opts.override);
  if (!Number.isInteger(opts.maxReads) || opts.maxReads < 1) throw new MigrationStop(EXIT.USAGE, '--max-reads N is required (the most Appwrite requests this run may make)');
  const apiKey = env.APPWRITE_API_KEY;
  if (!apiKey) throw new MigrationStop(EXIT.USAGE, 'APPWRITE_API_KEY is not set');
  const endpoint = (env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').replace(/\/$/, '');
  const project = env.APPWRITE_PROJECT || '6a54ac3a00272c02d6e0';
  if (!endpoint.startsWith('https://')) throw new MigrationStop(EXIT.USAGE, 'APPWRITE_ENDPOINT must be https');
  const credentials = opts.execute ? credentialsFromEnv(env) : null;

  const stateFile = path.join(opts.stateDir, 'state.json');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { version: 1, runId: randomUUID(), startedAt: new Date(now()).toISOString(), buckets: {} };
  const save = () => atomicWrite(stateFile, JSON.stringify(state));
  const appwrite = makeAppwrite({ endpoint, project, apiKey, fetchImpl, sleep, maxReads: opts.maxReads, maxRetries: opts.maxRetries, log, random });
  let stopError = null;

  try {
    // ---- 1. discover + count (a few reads) -------------------------------------------------------------------------------
    // Discovery succeeded => the real bucket list is authoritative (registry-only buckets that do not exist cost no 404 reads).
    // Discovery is skipped on resume (state.discovered) and with --no-discover / --bucket (then the registry or the list is used).
    let ids = opts.buckets || Object.keys(BUCKETS);
    if (opts.discover && !opts.buckets) {
      if (!state.discovered) {
        const found = []; let cursor = null;
        for (;;) {
          const d = await appwrite.get(`/storage/buckets?${[q({ method: 'limit', values: [100] }), ...(cursor ? [q({ method: 'cursorAfter', values: [cursor] })] : [])].join('&')}`);
          found.push(...d.buckets.map(b => b.$id));
          if (d.buckets.length < 100) break;
          cursor = d.buckets.at(-1).$id;
        }
        state.discovered = found;
      }
      ids = state.discovered;
    }
    for (const id of ids) if (!BUCKET_ID_RE.test(id)) throw new MigrationStop(EXIT.USAGE, `invalid bucket id ${id}`);
    for (const id of ids) {
      state.buckets[id] ||= { status: 'unknown', total: 0, listComplete: false, cursor: null, files: {} };
      const b = state.buckets[id];
      if (b.status !== 'unknown') continue; // counted on an earlier run
      try {
        const d = await appwrite.get(`/storage/buckets/${encodeURIComponent(id)}/files?${q({ method: 'limit', values: [1] })}`);
        b.status = 'ok'; b.total = d.total;
        if (d.total === 0) b.listComplete = true;
      } catch (e) {
        if (e.status === 404) { b.status = 'absent'; b.total = 0; b.listComplete = true; } else throw e;
      }
      save();
    }
    const selected = ids.map(id => state.buckets[id]);
    for (const b of selected) if (b.status === 'ok' && Object.keys(b.files).length >= b.total) b.listComplete = true;
    const est = estimateReads(selected, opts.pageSize);
    const rows = ids.map(id => `${id}: ${state.buckets[id].status}${state.buckets[id].status === 'ok' ? `, ${state.buckets[id].total} files` : ''}`);
    log(`Counted ${appwrite.counter.reads} reads so far. Buckets: ${rows.join(' | ') || '(none)'}`);
    log(`Estimated remaining reads: ${est.total} (${est.listing} list pages + ${est.downloads} downloads); this run's budget after counting: ${opts.maxReads - appwrite.counter.reads}.`);
    if (appwrite.counter.reads + est.total > opts.maxReads) throw new MigrationStop(EXIT.BUDGET, `estimate ${appwrite.counter.reads + est.total} exceeds --max-reads ${opts.maxReads}; nothing was copied. Raise the budget only if the Appwrite cycle allows it.`);
    if (!opts.execute) { log('Count only (no --execute): nothing was copied.'); save(); return EXIT.OK; }

    // ---- 2. list every file (metadata only; 1 read per page) --------------------------------------------------------------
    for (const id of ids) {
      const b = state.buckets[id];
      if (b.status !== 'ok') continue;
      while (!b.listComplete) {
        const qs = [q({ method: 'limit', values: [opts.pageSize] }), q({ method: 'orderAsc', attribute: '$id' }), ...(b.cursor ? [q({ method: 'cursorAfter', values: [b.cursor] })] : [])];
        const d = await appwrite.get(`/storage/buckets/${encodeURIComponent(id)}/files?${qs.join('&')}`);
        for (const f of d.files) {
          b.files[f.$id] ||= { size: f.sizeOriginal, contentType: f.mimeType, createdAt: f.$createdAt, permissions: f.$permissions || [], owner: ownerFromPermissions(f.$permissions) };
        }
        if (d.files.length) b.cursor = d.files.at(-1).$id;
        b.total = d.total ?? b.total;
        if (d.files.length < opts.pageSize || Object.keys(b.files).length >= b.total) b.listComplete = true; // no extra empty page when the total is an exact multiple
        save();
      }
    }

    // ---- 3. download -> sha256 -> S3 (1 read per file) ---------------------------------------------------------------------
    const saveEvery = selected.reduce((n, b) => n + Object.keys(b.files).length, 0) > 500 ? 20 : 1; // small sets: checkpoint after every file
    let sinceSave = 0;
    for (const id of ids) {
      const b = state.buckets[id];
      if (b.status !== 'ok') continue;
      for (const [fileId, f] of Object.entries(b.files)) {
        if (f.done) continue;
        if (!FILE_ID_RE.test(fileId)) { f.error = 'file id is not a valid S3 key segment'; continue; }
        if (!(f.size <= opts.maxFileBytes)) { f.error = `skipped: ${f.size} bytes exceeds --max-file-bytes`; continue; }
        let body;
        try {
          body = await appwrite.get(`/storage/buckets/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}/download`, { binary: true });
        } catch (e) {
          if (e.status >= 400 && e.status < 500) { f.error = `Appwrite download failed with HTTP ${e.status}`; continue; } // e.g. deleted after listing: record it, keep going
          throw e;
        }
        if (body.length !== f.size) { f.error = `size mismatch: Appwrite says ${f.size}, downloaded ${body.length}`; continue; }
        const sha256 = createHash('sha256').update(body).digest('hex');
        const key = `${prefixFor(id)}${fileId}`;
        const put = await putObject({ fetchImpl, sleep, random, opts, credentials, now, key, body, sha256, contentType: f.contentType, owner: f.owner, bucketId: id });
        if (put.error) { f.error = put.error; continue; }
        delete f.error;
        f.done = { key, sha256, bytes: body.length, at: new Date(now()).toISOString() };
        if (++sinceSave >= saveEvery) { save(); sinceSave = 0; }
      }
    }
  } catch (e) {
    if (!(e instanceof MigrationStop)) throw e;
    stopError = e;
  } finally {
    save();
  }

  writeManifest(state, { opts, endpoint, project, reads: appwrite.counter, now: now() });
  if (stopError) { log(`STOPPED: ${stopError.message}`); return stopError.exitCode; }
  const failed = Object.values(state.buckets).flatMap(b => Object.values(b.files)).filter(f => !f.done).length;
  log(failed ? `Finished with ${failed} file(s) not copied; see manifest errors, then re-run to retry.` : 'All files copied. Manifest written.');
  return failed ? EXIT.ERROR : EXIT.OK;
}

/** Manifest has sizes + sha256 per file. It deliberately omits original file names (an Rx file name can hold a patient's name). */
export function writeManifest(state, { opts, endpoint, project, reads, now }) {
  const files = [], buckets = [];
  for (const [id, b] of Object.entries(state.buckets)) {
    const list = Object.entries(b.files);
    const done = list.filter(([, f]) => f.done);
    buckets.push({ bucket: id, prefix: prefixFor(id), status: b.status, appwriteTotal: b.total, listed: list.length, migrated: done.length, failed: list.length - done.length, bytes: done.reduce((n, [, f]) => n + f.done.bytes, 0) });
    for (const [fileId, f] of list) {
      files.push({ bucket: id, fileId, key: f.done?.key ?? `${prefixFor(id)}${fileId}`, status: f.done ? 'migrated' : 'pending', size: f.size, bytes: f.done?.bytes, sha256: f.done?.sha256, contentType: f.contentType, owner: f.owner, permissions: f.permissions, createdAt: f.createdAt, error: f.error });
    }
  }
  const manifest = { version: 1, runId: state.runId, generatedAt: new Date(now).toISOString(), appwrite: { endpoint, project }, s3: { bucket: opts.s3Bucket, region: opts.region }, reads, buckets, files };
  const body = JSON.stringify(manifest, null, 2) + '\n';
  const file = path.join(opts.outDir, 'storage-manifest.json');
  atomicWrite(file, body);
  atomicWrite(`${file}.sha256`, `${sha256Hex(body)}  storage-manifest.json\n`);
  return manifest;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  run({ argv: process.argv.slice(2) }).then(code => { process.exitCode = code; }, e => {
    console.error(e instanceof MigrationStop ? e.message : `migration failed: ${e?.message || e}`);
    process.exitCode = e instanceof MigrationStop ? e.exitCode : EXIT.ERROR;
  });
}
