// Phase 0: count-only plan. One limit-1 list per exported collection (<= 1 billed read each), then a read estimate
// for the full export, checked against a budget that is well under the monthly cap. Writes plan.json.
import { assertMedicinesRule } from './collections.mjs';
import { putJson, runPrefix } from './store.mjs';

export function assertBudget(budget) {
  if (!Number.isInteger(budget) || budget <= 0 || budget > MONTHLY_READ_CAP) throw new Error(`budget must be an integer in (0, ${MONTHLY_READ_CAP}]`);
}
const assertCount = (name, v, min = 0) => { if (!Number.isInteger(v) || v < min) throw new Error(`${name} must be an integer >= ${min}`); };

export const APPWRITE_COUNT_CAP = 5000; // Appwrite stops counting at APP_LIMIT_COUNT; a total of 5000 is a floor.
export const MONTHLY_READ_CAP = 1_750_000; // Education / Pro plan DB reads per month.
export const DEFAULT_BUDGET = 200_000; // ~11% of the monthly cap.

export function estimateExportReads(n, pageSize) {
  if (n <= 0) return 1; // an empty result still bills one read
  // Each page bills max(1, docs returned); when n is an exact multiple of the page size the last page is empty (+1).
  return n + (n % pageSize === 0 ? 1 : 0);
}

export async function planRun({
  client, collections, store, runId, pageSize = 500, budget = DEFAULT_BUDGET, readsAlreadyUsed = 0,
  countHints = {}, allowMedicinesExport = false, now = () => new Date(), log = () => {},
}) {
  assertBudget(budget); assertCount('readsAlreadyUsed', readsAlreadyUsed); assertCount('pageSize', pageSize, 1);
  for (const [k, v] of Object.entries(countHints)) assertCount(`countHint ${k}`, v, 1);
  if (readsAlreadyUsed >= budget) throw new Error(`readsAlreadyUsed ${readsAlreadyUsed} >= budget ${budget}`);
  // All static checks happen before the first Appwrite call, so a bad config never spends reads.
  for (const c of collections) {
    assertMedicinesRule(c, { allowMedicinesExport });
    if (c.maxDocs != null) assertCount(`${c.id}.maxDocs`, c.maxDocs, 1);
    if (c.countHint != null) assertCount(`${c.id}.countHint`, c.countHint, 1);
  }
  const exportCount = collections.filter((c) => c.mode === 'export').length;
  if (readsAlreadyUsed + exportCount > budget) throw new Error(`phase 0 alone needs ${exportCount} reads; only ${budget - readsAlreadyUsed} left in the budget`);
  if (store && await store.get(`${runPrefix(runId)}/state.json`)) throw new Error(`run ${runId} already has state.json; resume it with "export" or use a new run id`);
  const rows = []; let phase0Reads = 0;
  for (const c of collections) {
    if (c.mode !== 'export') { rows.push({ id: c.id, mode: c.mode, estimatedReads: 0, note: c.note || null }); continue; }
    const r = await client.count(c.id);
    phase0Reads += Math.max(1, r.returned);
    const floor = r.total >= APPWRITE_COUNT_CAP;
    const hint = c.countHint ?? countHints[c.id];
    let expected = r.total; let unknown = false;
    if (floor) { if (Number(hint) >= r.total) expected = Number(hint); else unknown = true; }
    // When maxDocs binds, the exporter stops exactly at maxDocs (no trailing empty page), so the cost is maxDocs.
    const capBinds = c.maxDocs > 0 && (unknown || expected >= c.maxDocs);
    const estimatedReads = capBinds ? c.maxDocs : unknown ? null : estimateExportReads(expected, pageSize);
    // expected = what the export should produce: the count, or maxDocs when the cap binds. Unknown (floor, no hint) = no check.
    const exp = unknown ? null : (c.maxDocs > 0 ? Math.min(expected, c.maxDocs) : expected);
    rows.push({ id: c.id, mode: 'export', appwriteTotal: r.total, totalIsFloor: floor, countHint: hint ?? null, expected: exp, maxDocs: c.maxDocs ?? null, estimatedReads });
    log({ msg: 'plan-count', id: c.id, total: r.total, floor });
  }
  const unknownIds = rows.filter((x) => x.mode === 'export' && x.estimatedReads == null).map((x) => x.id);
  const exportReads = rows.reduce((s, x) => s + (x.estimatedReads || 0), 0);
  const totalReads = phase0Reads + exportReads;
  const reasons = [];
  if (unknownIds.length) reasons.push(`count is a floor (>= ${APPWRITE_COUNT_CAP}) with no countHint/maxDocs: ${unknownIds.join(', ')}`);
  if (readsAlreadyUsed + totalReads > budget) reasons.push(`estimate ${totalReads} + already used ${readsAlreadyUsed} > budget ${budget}`);
  const plan = {
    runId, createdAt: now().toISOString(), pageSize, budget, readsAlreadyUsed, monthlyReadCap: MONTHLY_READ_CAP,
    phase0Reads, exportReads, totalReads, ok: reasons.length === 0, reasons, collections: rows,
  };
  if (store) await putJson(store, `${runPrefix(runId)}/plan.json`, plan);
  return plan;
}
