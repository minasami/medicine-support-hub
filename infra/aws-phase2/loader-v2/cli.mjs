#!/usr/bin/env node
// Loader v2 CLI. See README.md. Commands: plan | export | run (plan+export) | verify | load | status
import path from 'node:path'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url';
import { parseArgs, newRunId } from './src/args.mjs';
import { assertAfterReset, OVERRIDE_FLAG } from './src/guard.mjs';
import { resolveCollections, loadSchemaFileIfPresent } from './src/collections.mjs';
import { createAppwriteClient } from './src/appwrite.mjs';
import { createFixtureClient, loadFixtureDir } from './src/fixture-client.mjs';
import { createLocalStore, createS3Store, mirrorStores, DEFAULT_BUCKET, getJson, runPrefix } from './src/store.mjs';
import { planRun, DEFAULT_BUDGET } from './src/plan.mjs';
import { exportRun, verifyRun } from './src/export.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const log = (o) => console.error(JSON.stringify(o));

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._[0];
  if (!cmd || a.help) { console.log(fs.readFileSync(path.join(here, 'README.md'), 'utf8').split('## Commands')[1]?.split('\n## ')[0] || 'see README.md'); return; }
  const runId = a['run-id'] || (['plan', 'run'].includes(cmd) ? newRunId() : null);
  if (!runId) throw new Error('--run-id is required');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(runId)) throw new Error('bad --run-id');

  const fixtures = a.source === 'fixtures';
  const needsAppwrite = ['plan', 'export', 'run'].includes(cmd);
  // Date guard first, before anything else is touched.
  if (needsAppwrite && !fixtures) {
    const g = assertAfterReset({ override: a['override-date-guard'] === true });
    if (g.overridden) log({ msg: 'date-guard-overridden', flag: OVERRIDE_FLAG });
  }

  let store = a.store === 'local' ? createLocalStore(a['local-dir'] || './out') : await createS3Store({ bucket: a.bucket || DEFAULT_BUCKET });
  if (a['state-mirror']) store = mirrorStores(store, createLocalStore(a['state-mirror']));

  let client = null;
  if (needsAppwrite) {
    if (fixtures) client = createFixtureClient(loadFixtureDir(a.fixtures || path.join(here, 'test/fixtures/collections')));
    else {
      client = createAppwriteClient({
        endpoint: process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1',
        projectId: process.env.APPWRITE_PROJECT_ID || '6a54ac3a00272c02d6e0',
        databaseId: process.env.APPWRITE_DATABASE_ID || 'medicine_support_hub',
        apiKey: process.env.APPWRITE_API_KEY, api: a.api || 'documents', log,
      });
    }
  }
  const budget = Number(a.budget || DEFAULT_BUDGET);
  const pageSize = Number(a['page-size'] || 500);

  if (cmd === 'plan' || cmd === 'run') {
    const config = JSON.parse(fs.readFileSync(a.config || path.join(here, 'collections.config.json'), 'utf8'));
    const schemaPath = a.schema || path.join(here, '../schema/collections.json');
    const schemaJson = a['no-schema'] ? null : loadSchemaFileIfPresent(schemaPath);
    log({ msg: 'collections-source', config: true, schemaExtractor: schemaJson ? schemaPath : null });
    const collections = resolveCollections({ config, schemaJson, only: a.only ? String(a.only).split(',') : null });
    const plan = await planRun({
      client, collections, store, runId, pageSize, budget, readsAlreadyUsed: Number(a['reads-already-used'] || 0),
      countHints: a['count-hint'] || {}, allowMedicinesExport: a['allow-medicines-export'] === true, log,
    });
    console.log(JSON.stringify({ runId, ok: plan.ok, phase0Reads: plan.phase0Reads, totalReads: plan.totalReads, budget, reasons: plan.reasons, plan: `${store.describe()}/${runPrefix(runId)}/plan.json` }, null, 1));
    if (!plan.ok) { process.exitCode = 2; return; }
    if (cmd === 'plan') return;
  }
  if (cmd === 'export' || cmd === 'run') {
    const r = await exportRun({ client, store, runId, pageSize: a['page-size'] ? pageSize : undefined, chunkDocs: Number(a['chunk-docs'] || 5000), budget: a.budget ? budget : undefined, log });
    const summary = Object.fromEntries(Object.entries(r.state.collections).map(([k, v]) => [k, { status: v.status, exported: v.exported, chunks: v.chunks.length }]));
    console.log(JSON.stringify({ runId, done: r.done, reason: r.reason || null, readsUsed: r.state.readsUsed, collections: summary }, null, 1));
    if (!r.done) process.exitCode = 3;
    return;
  }
  if (cmd === 'verify') {
    const problems = await verifyRun({ store, runId });
    console.log(JSON.stringify({ runId, ok: problems.length === 0, problems }, null, 1));
    if (problems.length) process.exitCode = 4;
    return;
  }
  if (cmd === 'status') {
    const p = runPrefix(runId);
    console.log(JSON.stringify({ plan: await getJson(store, `${p}/plan.json`), state: await getJson(store, `${p}/state.json`), manifest: await getJson(store, `${p}/manifest.json`) }, null, 1));
    return;
  }
  if (cmd === 'load') {
    const { connectDb } = await import('./src/db.mjs'); const { loadRun } = await import('./src/load.mjs');
    const db = await connectDb();
    try {
      const r = await loadRun({ store, db, runId, only: a.only ? String(a.only).split(',') : null, mirror: a.mirror === true, acceptCountDrift: a['accept-count-drift'] === true, log });
      console.log(JSON.stringify(r, null, 1)); if (r.failures) process.exitCode = 5;
    } finally { await db.end(); }
    return;
  }
  throw new Error(`unknown command ${cmd}`);
}

main().catch((e) => { console.error(`loader-v2: ${e.name}: ${e.message}`); process.exitCode = 1; });
