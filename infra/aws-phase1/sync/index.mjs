// meds-hub-catalog-sync: Appwrite -> RDS one-way catalog sync. Runs OUTSIDE the VPC (needs internet), reads Appwrite
// anonymously (GET only, public read("any") tables), and hands batches to meds-hub-catalog-loader (inside the VPC).
// Idempotent: watermark uses >= on $updatedAt and the loader only replaces rows whose doc actually changed.
import zlib from 'node:zlib';
import { LambdaClient, InvokeCommand } from '@aws-sdk/client-lambda';
const lambda = new LambdaClient({});
const E = process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1', P = process.env.APPWRITE_PROJECT || '6a54ac3a00272c02d6e0', DB = 'medicine_support_hub';
const TABLES = (process.env.TABLES || 'medicines,company_profiles,company_portfolios,medicine_facets,pharmacy_inventory_items,manufacturer_stock_batches,manufacturer_stock_lots,platform_taxonomy,catalog_quality_flags,pair_interest').split(',');
const q = o => 'queries[]=' + encodeURIComponent(JSON.stringify(o));
const gz = v => zlib.gzipSync(JSON.stringify(v)).toString('base64');
async function loader(payload) {
  const r = await lambda.send(new InvokeCommand({ FunctionName: process.env.LOADER_FN || 'meds-hub-catalog-loader', Payload: Buffer.from(JSON.stringify(payload)) }));
  const body = JSON.parse(Buffer.from(r.Payload).toString() || 'null');
  if (r.FunctionError) throw new Error(`loader ${payload.op}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}
async function get(t, qs) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${E}/databases/${DB}/collections/${t}/documents?${qs.join('&')}`, { method: 'GET', headers: { 'X-Appwrite-Project': P } });
    if (r.ok) return r.json();
    if (r.status !== 429 && r.status < 500) throw new Error(`${t} HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    await new Promise(s => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error(`${t}: Appwrite retries exhausted`);
}
export const handler = async (ev = {}) => {
  const started = Date.now();
  const state = Object.fromEntries((await loader({ op: 'state_get' })).map(r => [r.tbl, r.watermark]));
  // Full id reconcile (hard deletions) once a day (first run after 03:00 UTC) or on demand. It reads every id
  // (~100k documents), so it is kept daily to stay well inside Appwrite read quotas; merges/hides travel as normal updates.
  const now = new Date();
  const reconcile = ev.reconcile ?? (now.getUTCHours() === 3 && now.getUTCMinutes() < 15);
  const summary = { at: new Date().toISOString(), reconcile, tables: {} };
  for (const t of (ev.tables || TABLES)) {
    const s = { fetched: 0, changed: 0 };
    try {
      // Default watermark for a table never synced: 24h back (the initial full load was done by load.mjs).
      const since = ev.since || state[t] || new Date(Date.now() - 864e5).toISOString();
      let cursor = null, max = since, batch = [];
      const flush = async () => { if (!batch.length) return; const r = await loader({ op: 'upsert', table: t, data: gz(batch) }); s.changed += r.changed; batch = []; };
      for (;;) {
        const qs = [q({ method: 'greaterThanEqual', attribute: '$updatedAt', values: [new Date(since).toISOString()] }), q({ method: 'orderAsc', attribute: '$updatedAt' }), q({ method: 'limit', values: [500] })];
        if (cursor) qs.push(q({ method: 'cursorAfter', values: [cursor] }));
        const d = await get(t, qs);
        for (const doc of d.documents) { batch.push(doc); if (doc.$updatedAt > max) max = doc.$updatedAt; }
        s.fetched += d.documents.length;
        if (batch.length >= 2000) await flush();
        if (d.documents.length < 500) break;
        cursor = d.documents.at(-1).$id;
      }
      await flush();
      if (reconcile) {
        const ids = []; let c = null;
        for (;;) {
          const qs = [q({ method: 'select', values: ['$id'] }), q({ method: 'orderAsc', attribute: '$id' }), q({ method: 'limit', values: [5000] })];
          if (c) qs.push(q({ method: 'cursorAfter', values: [c] }));
          const d = await get(t, qs); ids.push(...d.documents.map(x => x.$id));
          if (d.documents.length < 5000) break; c = d.documents.at(-1).$id;
        }
        s.appwriteCount = ids.length;
        Object.assign(s, await loader({ op: 'reconcile', table: t, data: gz(ids) }));
      }
      s.watermark = max;
      await loader({ op: 'state_set', table: t, watermark: max, result: s });
    } catch (e) { s.error = String(e.message || e).slice(0, 300); }
    summary.tables[t] = s;
  }
  summary.ms = Date.now() - started;
  summary.errors = Object.values(summary.tables).filter(x => x.error).length;
  console.log(JSON.stringify({ msg: 'catalog-sync', ...summary }));
  if (summary.errors) throw new Error(`catalog-sync: ${summary.errors} table(s) failed; see log`);
  return summary;
};
