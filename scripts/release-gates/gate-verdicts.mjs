/** Pure verdicts shared with regression tests. A timeout or one freeze cannot hide in a median. */
export function repetitionFailures(reps, longLimit) {
  return reps.flatMap((r, i) => [
    ...(!Number.isFinite(r.ms) ? [`run ${i + 1}/${reps.length} search timed out`] : []),
    ...(!Number.isFinite(r.longTask) || r.longTask > longLimit
      ? [`run ${i + 1}/${reps.length} long task ${r.longTask} ms > ${longLimit} ms`] : []),
  ]);
}

export async function applyMemoryPressure(cdp) {
  try { await cdp.send('Memory.simulatePressureNotification', { level: 'critical' }); }
  catch (error) { throw new Error(`memory-pressure simulation failed: ${error?.message || error}`); }
}

export function detailGapVerdict({ conditionsOk, hiddenPresent, recognizedState, controlPresent }) {
  if (!conditionsOk || !controlPresent) return 'PROBE ERROR';
  if (hiddenPresent) return 'KNOWN GAP';
  return recognizedState ? 'APPEARS FIXED' : 'PROBE ERROR';
}
