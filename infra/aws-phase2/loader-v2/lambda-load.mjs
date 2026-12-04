// Optional Lambda wrapper for the load step (inside the phase-1 VPC; S3 via the existing gateway endpoint). NOT deployed by this PR.
// Event: {"runId":"...", "only":["prescriptions"], "mirror":false}
import { createS3Store } from './src/store.mjs';
import { connectDb } from './src/db.mjs';
import { loadRun } from './src/load.mjs';

export const handler = async (ev = {}) => {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(ev.runId || '')) throw new Error('runId required');
  const store = await createS3Store({ bucket: process.env.EXPORT_BUCKET });
  const db = await connectDb();
  try {
    const r = await loadRun({ store, db, runId: ev.runId, only: ev.only || null, mirror: ev.mirror === true, acceptCountDrift: ev.acceptCountDrift === true, log: (o) => console.log(JSON.stringify(o)) });
    if (r.failures) throw new Error(`load: ${r.failures} collection(s) failed: ${JSON.stringify(r.results).slice(0, 1000)}`);
    return r;
  } finally { await db.end(); }
};
