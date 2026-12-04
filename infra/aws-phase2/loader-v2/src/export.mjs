// Cursor-paged, resumable export: Appwrite -> gzip NDJSON chunks + manifest.json + checksums.sha256.
// State (state.json, same store) is saved after every chunk, so a crash re-reads at most one chunk.
import zlib from 'node:zlib'; import crypto from 'node:crypto';
import { chunkKey, getJson, putJson, runPrefix } from './store.mjs';
import { DeadlineError } from './retry.mjs';
import { assertBudget } from './plan.mjs';

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function encodeChunk(docs) {
  const ndjson = Buffer.from(docs.map((d) => JSON.stringify(d)).join('\n') + '\n');
  const gz = zlib.gzipSync(ndjson, { level: 9 }); // Node writes mtime 0, so equal input -> equal bytes
  return { gz, sha256: sha256(gz), ndjsonSha256: sha256(ndjson), bytes: gz.length, count: docs.length };
}

export function decodeChunk(gz) {
  const text = zlib.gunzipSync(gz).toString('utf8');
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function initState(plan) {
  const collections = {};
  for (const c of plan.collections) {
    if (c.mode !== 'export') continue;
    collections[c.id] = { status: 'pending', cursor: null, nextPart: 1, exported: 0, chunks: [], maxUpdatedAt: null };
  }
  return { runId: plan.runId, version: 1, readsUsed: 0, collections, startedAt: null, updatedAt: null };
}

export async function exportRun({
  client, store, runId, pageSize, chunkDocs = 5000, budget, deadline = null,
  now = () => new Date(), log = () => {},
}) {
  const prefix = runPrefix(runId);
  const plan = await getJson(store, `${prefix}/plan.json`);
  if (!plan) throw new Error(`no plan.json for run ${runId}; run "plan" first`);
  if (!plan.ok) throw new Error(`plan for ${runId} was rejected: ${plan.reasons.join('; ')}`);
  pageSize = pageSize ?? plan.pageSize; budget = budget ?? plan.budget;
  assertBudget(budget);
  if (!Number.isInteger(pageSize) || pageSize < 1 || !Number.isInteger(chunkDocs) || chunkDocs < 1) throw new Error('pageSize and chunkDocs must be positive integers');
  const stateKey = `${prefix}/state.json`;
  const state = (await getJson(store, stateKey)) || initState(plan);
  state.startedAt ||= now().toISOString();
  const save = async () => { state.updatedAt = now().toISOString(); await putJson(store, stateKey, state); };
  const remaining = () => budget - plan.readsAlreadyUsed - plan.phase0Reads - state.readsUsed;

  for (const p of plan.collections) {
    if (p.mode !== 'export') continue;
    const s = state.collections[p.id];
    if (s.status === 'done') continue;
    s.status = 'in_progress';
    let cursor = s.cursor; let buf = [];
    const cap = p.maxDocs > 0 ? p.maxDocs : Infinity;
    const flush = async () => {
      if (!buf.length) return;
      const ch = encodeChunk(buf);
      const key = chunkKey(runId, p.id, s.nextPart);
      await store.put(key, ch.gz, 'application/gzip');
      s.chunks.push({ part: s.nextPart, key, count: ch.count, bytes: ch.bytes, sha256: ch.sha256, ndjsonSha256: ch.ndjsonSha256 });
      s.nextPart += 1; s.exported += ch.count; s.cursor = buf.at(-1).$id; buf = [];
      await save();
      log({ msg: 'chunk', id: p.id, key, count: ch.count });
    };
    for (;;) {
      const already = s.exported + buf.length;
      if (already >= cap) { s.capped = true; break; }
      // A page bills at most `limit` reads (min 1), so clamp the page to what is left of the budget.
      const limit = Math.min(pageSize, cap - already, remaining());
      if (limit < 1) { await flush(); await save(); return { done: false, reason: 'budget', state }; }
      if (deadline && now().getTime() >= deadline) { await flush(); await save(); return { done: false, reason: 'deadline', state }; }
      let d;
      try { d = await client.page(p.id, { limit, cursor, deadline }); } catch (e) {
        if (e instanceof DeadlineError) { await flush(); await save(); return { done: false, reason: 'deadline', state }; }
        await save(); throw e;
      }
      state.readsUsed += Math.max(1, d.documents.length);
      for (const doc of d.documents) {
        buf.push(doc);
        if (doc.$updatedAt && (!s.maxUpdatedAt || doc.$updatedAt > s.maxUpdatedAt)) s.maxUpdatedAt = doc.$updatedAt;
      }
      if (d.documents.length) cursor = d.documents.at(-1).$id;
      if (buf.length >= chunkDocs) await flush(); else await save(); // readsUsed is persisted after every page
      if (d.documents.length < limit) break; // fewer than asked (even when clamped) = end of collection
    }
    await flush();
    s.status = 'done'; s.finishedAt = now().toISOString();
    await save();
  }
  const manifest = await writeManifest({ store, runId, plan, state, now });
  return { done: true, state, manifest };
}

export async function writeManifest({ store, runId, plan, state, now = () => new Date() }) {
  const prefix = runPrefix(runId);
  const collections = {}; const lines = [];
  for (const p of plan.collections) {
    if (p.mode !== 'export') { collections[p.id] = { mode: p.mode, note: p.note ?? null }; continue; }
    const s = state.collections[p.id];
    const match = p.expected == null ? null : s.exported === p.expected;
    collections[p.id] = {
      mode: 'export', expected: p.expected, appwriteTotal: p.appwriteTotal, totalIsFloor: p.totalIsFloor,
      exported: s.exported, match, capped: !!s.capped, maxUpdatedAt: s.maxUpdatedAt, chunks: s.chunks,
    };
    for (const ch of s.chunks) lines.push(`${ch.sha256}  ${ch.key.slice(prefix.length + 1)}`);
  }
  const manifest = {
    runId, format: 'appwrite-export/v1', createdAt: now().toISOString(), startedAt: state.startedAt,
    readsUsed: plan.phase0Reads + state.readsUsed, plannedReads: plan.totalReads, budget: plan.budget, collections,
  };
  await putJson(store, `${prefix}/manifest.json`, manifest);
  const manifestSha = sha256(await store.get(`${prefix}/manifest.json`));
  lines.push(`${manifestSha}  manifest.json`);
  await store.put(`${prefix}/checksums.sha256`, Buffer.from(lines.join('\n') + '\n'), 'text/plain');
  return manifest;
}

// Re-hash every chunk in the store and compare with manifest + checksums file. Returns a list of problems.
export async function verifyRun({ store, runId }) {
  const prefix = runPrefix(runId); const problems = [];
  const manifestBuf = await store.get(`${prefix}/manifest.json`);
  if (!manifestBuf) return [`missing ${prefix}/manifest.json`];
  const sums = new Map(((await store.get(`${prefix}/checksums.sha256`))?.toString('utf8') || '')
    .split('\n').filter(Boolean).map((l) => { const [h, f] = l.split(/\s+/); return [f, h]; }));
  if (sums.get('manifest.json') !== sha256(manifestBuf)) problems.push('manifest.json checksum mismatch');
  const manifest = JSON.parse(manifestBuf.toString('utf8'));
  for (const [id, c] of Object.entries(manifest.collections)) {
    if (c.mode !== 'export') continue;
    let n = 0;
    for (const ch of c.chunks) {
      if (!ch.key.startsWith(`${prefix}/${id}/`) || ch.key.includes('..')) { problems.push(`${id}: chunk key outside the run prefix: ${ch.key}`); continue; }
      const b = await store.get(ch.key);
      if (!b) { problems.push(`${id}: missing ${ch.key}`); continue; }
      const h = sha256(b);
      if (h !== ch.sha256) problems.push(`${id}: sha256 mismatch ${ch.key}`);
      if (sums.get(ch.key.slice(prefix.length + 1)) !== h) problems.push(`${id}: checksums.sha256 mismatch ${ch.key}`);
      try { n += decodeChunk(b).length; } catch (e) { problems.push(`${id}: cannot decode ${ch.key}: ${e.message}`); }
    }
    if (n !== c.exported) problems.push(`${id}: chunk rows ${n} != exported ${c.exported}`);
  }
  return problems;
}
