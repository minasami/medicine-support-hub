import test from 'node:test';
import assert from 'node:assert/strict';
import { repetitionFailures, applyMemoryPressure, detailGapVerdict } from './gate-verdicts.mjs';
test('one freeze or timeout fails even when the other two repetitions pass', () => {
  assert.equal(repetitionFailures([{ms:100,longTask:10},{ms:100,longTask:1300},{ms:100,longTask:10}],1000).length,1);
  assert.match(repetitionFailures([{ms:100,longTask:10},{ms:null,longTask:10},{ms:100,longTask:10}],1000)[0],/timed out/);
  assert.deepEqual(repetitionFailures([{ms:100,longTask:10}],1000),[]);
});
test('unsupported memory-pressure command fails visibly; acknowledged command passes', async () => {
  await assert.rejects(applyMemoryPressure({send:async()=>{throw new Error('unsupported')}}), /memory-pressure simulation failed: unsupported/);
  let calls=0; await applyMemoryPressure({send:async(method,args)=>{calls++;assert.equal(method,'Memory.simulatePressureNotification');assert.equal(args.level,'critical')}});
  assert.equal(calls,1);
});
test('wrong product, generic error and missing control cannot be called fixed', () => {
  const base={conditionsOk:true,hiddenPresent:false,controlPresent:true,recognizedState:false};
  assert.equal(detailGapVerdict(base),'PROBE ERROR');
  assert.equal(detailGapVerdict({...base,recognizedState:true}),'APPEARS FIXED');
  assert.equal(detailGapVerdict({...base,recognizedState:true,controlPresent:false}),'PROBE ERROR');
  assert.equal(detailGapVerdict({...base,hiddenPresent:true}),'KNOWN GAP');
  assert.equal(detailGapVerdict({...base,recognizedState:true,conditionsOk:false}),'PROBE ERROR');
});
