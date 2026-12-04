// Optional Lambda wrapper (outside the VPC, like meds-hub-catalog-sync). NOT deployed by this PR.
// Event: {"op":"plan"|"export", "runId":"...", "budget":200000, "readsAlreadyUsed":0, "countHints":{}, "overrideDateGuard":false}
// "export" works until ~60 s before the Lambda timeout, saves state to S3 and returns {done:false}; invoke again to resume.
import fs from 'node:fs';
import { assertAfterReset } from './src/guard.mjs';
import { createAppwriteClient } from './src/appwrite.mjs';
import { resolveCollections } from './src/collections.mjs';
import { createS3Store } from './src/store.mjs';
import { planRun, DEFAULT_BUDGET } from './src/plan.mjs';
import { exportRun } from './src/export.mjs';

async function apiKey() {
  // SSM Parameter Store SecureString (standard tier: no charge), name in APPWRITE_API_KEY_PARAM.
  const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
  const r = await new SSMClient({}).send(new GetParameterCommand({ Name: process.env.APPWRITE_API_KEY_PARAM, WithDecryption: true }));
  return r.Parameter.Value;
}

export const handler = async (ev = {}, ctx = {}) => {
  assertAfterReset({ override: ev.overrideDateGuard === true });
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(ev.runId || '')) throw new Error('runId required');
  const log = (o) => console.log(JSON.stringify(o));
  const store = await createS3Store({ bucket: process.env.EXPORT_BUCKET });
  const client = createAppwriteClient({
    endpoint: process.env.APPWRITE_ENDPOINT, projectId: process.env.APPWRITE_PROJECT_ID, databaseId: process.env.APPWRITE_DATABASE_ID || 'medicine_support_hub',
    apiKey: await apiKey(), log,
  });
  if (ev.op === 'plan') {
    const config = JSON.parse(fs.readFileSync(new URL('./collections.config.json', import.meta.url), 'utf8'));
    let schemaJson = null; try { schemaJson = JSON.parse(fs.readFileSync(new URL('./schema/collections.json', import.meta.url), 'utf8')); } catch {}
    const plan = await planRun({ client, collections: resolveCollections({ config, schemaJson, only: ev.only || null }), store, runId: ev.runId,
      budget: ev.budget || DEFAULT_BUDGET, readsAlreadyUsed: ev.readsAlreadyUsed || 0, countHints: ev.countHints || {}, log });
    return { ok: plan.ok, totalReads: plan.totalReads, reasons: plan.reasons };
  }
  if (ev.op === 'export') {
    const deadline = Date.now() + Math.max(0, (ctx.getRemainingTimeInMillis?.() ?? 840_000) - 60_000);
    const r = await exportRun({ client, store, runId: ev.runId, deadline, log });
    return { done: r.done, reason: r.reason || null, readsUsed: r.state.readsUsed };
  }
  throw new Error('op must be plan or export');
};
