#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tariff-regression-'));
const snapshot = { $id:'test-doc',canonical_id:17,name_en:'Reviewed medicine',name_ar:'دواء',strength:'10 mg',dosage_form:'tablet',form:null,pack:'20 tablets',registration_no:'ABC-1',official_tariff_egp:null,current_price_egp:27 };
const product = { name_en:snapshot.name_en,strength:snapshot.strength,dosage_form:snapshot.dosage_form,official_tariff_egp:12 };
try {
  fs.writeFileSync(path.join(tmp,'tariff.json'),JSON.stringify({source:'moh_eda_tariff',products:[product]}));
  fs.writeFileSync(path.join(tmp,'export.json'),JSON.stringify([snapshot]));
  // Every HTTP operation is intercepted; no credentials or real database are used.
  fs.writeFileSync(path.join(tmp,'mock.mjs'),`import fs from 'node:fs';
    globalThis.fetch = async (_url, options = {}) => {
      if (options.method === 'PATCH') {
        fs.appendFileSync(process.env.TEST_PATCHES, options.body+'\\n');
        return Response.json({});
      }
      if (options.method !== 'GET') throw new Error('Unexpected HTTP method');
      return Response.json(JSON.parse(process.env.TEST_LIVE_DOC));
    };`);
  function run(live, flags = []) {
    const patches=path.join(tmp,'patches');fs.writeFileSync(patches,'');
    const report=path.join(tmp,'report.json');
    const out=spawnSync(process.execPath,['--import',path.join(tmp,'mock.mjs'),'scripts/enrich-appwrite-from-moh-tariff.mjs',
      '--data',path.join(tmp,'tariff.json'),'--export',path.join(tmp,'export.json'),'--report',report,'--throttle-ms','1',...flags],
      {encoding:'utf8',env:{...process.env,APPWRITE_API_KEY:'offline-only',APPWRITE_ENDPOINT:'https://offline.invalid/v1',TEST_PATCHES:patches,TEST_LIVE_DOC:JSON.stringify(live)}});
    assert.equal(out.status,0,out.stderr);
    return {report:JSON.parse(fs.readFileSync(report)),patches:fs.readFileSync(patches,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)};
  }
  assert.equal(run(snapshot).patches.length,0,'default is dry-run');
  let result=run(snapshot,['--write']);
  assert.equal(result.patches.length,1);assert.equal(result.patches[0].data.official_tariff_egp,12);
  assert.ok(!('current_price_egp' in result.patches[0].data),'existing display price preserved');
  assert.equal(run({...snapshot,official_tariff_egp:99},['--write']).patches.length,0);
  assert.equal(run({...snapshot,official_tariff_egp:99},['--write','--force']).patches[0].data.official_tariff_egp,12);
  for (const [field,value] of Object.entries({$id:'different-key',canonical_id:18,name_en:'Different medicine',name_ar:'اسم مختلف',strength:'100 mg',dosage_form:'capsule',form:'injection',pack:'40 tablets',registration_no:'ABC-2'})) {
    result=run({...snapshot,[field]:value},['--write','--force']);
    assert.equal(result.patches.length,0,`${field}: force must not override identity checks`);
    assert.equal(result.report.stats.skipped,1);
    assert.equal(result.report.samples.identity_mismatches[0].field,field);
  }
  result=run({...snapshot,official_tariff_egp:null},['--write']);
  assert.deepEqual(result.report.samples.matched[0].matched_keys,['name_en']);
  // Matching normalizes punctuation in tariff fields, but export/live drift must
  // still be rejected even if it normalizes to the same tariff value.
  const formatted = {...snapshot,strength:'500-mg',pack:'20-tablets',registration_no:'ABC-1',dosage_form:'film-coated',form:'oral-tablet'};
  const tariff = {...product,strength:'500 mg',pack:'20 tablets',registration_no:'ABC 1',dosage_form:'film coated',form:'oral tablet'};
  fs.writeFileSync(path.join(tmp,'export.json'),JSON.stringify([formatted]));
  fs.writeFileSync(path.join(tmp,'tariff.json'),JSON.stringify({source:'moh_eda_tariff',products:[tariff]}));
  result=run(formatted,['--write']);
  assert.equal(result.patches.length,1,'tariff punctuation differences accepted consistently with matching');
  for (const field of ['strength','pack','registration_no','dosage_form','form']) {
    result=run({...formatted,[field]:tariff[field]},['--write','--force']);
    assert.equal(result.patches.length,0,`${field}: export/live comparison must remain strict`);
    assert.equal(result.report.samples.identity_mismatches[0].field,field);
  }
  console.log('Live identity and fill-only regressions passed');
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }

process.env.APPWRITE_API_KEY='offline-only';
const {default:handler,tariffWindow}=await import('../functions/eda-tariff-sync/src/main.js');
const originalFetch=globalThis.fetch, originalNow=Date.now;
const saved=Object.fromEntries(['TARIFF_JSON_URL','TARIFF_SYNC_WRITE','TARIFF_THROTTLE_MS','TARIFF_ROTATION_SECONDS','TARIFF_CRON_LIMIT'].map(k=>[k,process.env[k]]));
const products=Array.from({length:5},(_,i)=>({name_en:`Product ${i}`,official_tariff_egp:10+i}));
let failPatch=false,patches=[],fetches=[];
try {
  process.env.TARIFF_JSON_URL='https://offline.invalid/tariff.json';
  process.env.TARIFF_CRON_LIMIT='2';
  process.env.TARIFF_THROTTLE_MS='0';process.env.TARIFF_ROTATION_SECONDS='86400';
  delete process.env.TARIFF_SYNC_WRITE;
  globalThis.fetch=async(url,options={})=>{
    fetches.push(url);
    if(url===process.env.TARIFF_JSON_URL)return Response.json({source:'moh_eda_tariff',products});
    if(options.method==='PATCH'){
      patches.push(url);return failPatch?new Response('offline failure',{status:400}):Response.json({});
    }
    const query=JSON.parse(new URL(url).searchParams.getAll('queries[]')[0]);
    return Response.json({total:1,documents:[{$id:query.values[0],name_en:query.values[0]}]});
  };
  const invoke=body=>handler({req:{body},res:{json:(data,status=200)=>({data,status})},log(){},error(){}});
  Date.now=()=>0;
  for (const limit of [1, 500, 99999, -1, 'invalid']) {
    assert.equal((await invoke({limit})).data.scanned,2,'caller cannot override environment batch size');
  }
  process.env.TARIFF_CRON_LIMIT='99999';
  const originalProducts=[...products];
  products.splice(0,products.length,...Array.from({length:501},(_,i)=>({name_en:`Cap test ${i}`,official_tariff_egp:10})));
  assert.equal((await invoke({limit:1})).data.scanned,500,'environment limit is capped at 500');
  products.splice(0,products.length,...originalProducts);
  process.env.TARIFF_CRON_LIMIT='2';
  const covered=[];
  for(let day=0;day<3;day++){
    Date.now=()=>day*86400000;
    const {data,status}=await invoke({limit:2});
    assert.equal(status,200);assert.equal(data.dry_run,true);assert.equal(data.offset,day*2);
    covered.push(...data.results.map(r=>r.name));
  }
  assert.deepEqual(covered,products.map(p=>p.name_en));assert.equal(patches.length,0);
  Date.now=()=>3*86400000;
  assert.equal((await invoke({limit:2})).data.offset,0,'wrap after all pages');
  assert.deepEqual(tariffWindow([],2).products,[]);
  assert.equal((await invoke({url:'https://attacker.invalid'})).status,400);
  assert.ok(fetches.every(u=>u.startsWith('https://offline.invalid') || u.includes('/databases/')));
  process.env.TARIFF_SYNC_WRITE='TRUE';await invoke({limit:2});assert.equal(patches.length,0,'only literal true enables writes');
  process.env.TARIFF_SYNC_WRITE='true';await invoke({limit:2,dry_run:true});assert.equal(patches.length,0);
  failPatch=true;
  const failed=await invoke({limit:2});
  assert.equal(failed.status,502);assert.equal(failed.data.success,false);assert.equal(failed.data.errors,2);assert.equal(failed.data.patched,0);assert.equal(failed.data.scanned,2);
  failPatch=false;
  const success=await invoke({limit:2});assert.equal(success.status,200);assert.equal(success.data.patched,2);assert.equal(success.data.errors,0);
  console.log('Rotating scheduler, failure counts and write-gate regressions passed');
} finally {
  globalThis.fetch=originalFetch;Date.now=originalNow;
  for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
}
