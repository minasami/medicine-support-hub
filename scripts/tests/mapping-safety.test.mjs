import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { importWebModule } from './bundle-ts.mjs';
import { classifyMapping, auditMappings } from '../audit-catalog-mappings.mjs';

// Import the actual runtime resolver and link builder in ONE bundle (shared cache).
const entry='apps/web/src/lib/mapping-safety-test-entry.ts';
fs.writeFileSync(entry, 'export * from "./canonical-id-map"; export * from "./catalog-links"; export * from "./medicines-appwrite-page"; export * from "./sku-canonical-map";');
const runtime = await importWebModule('src/lib/mapping-safety-test-entry.ts');
fs.unlinkSync(entry);
const originalFetch=globalThis.fetch;
const map={version:2,static_to_live:{10899:50693,7:1002},name_to_live:{amikacin:50693}};
async function load(data) {runtime.resetCanonicalIdMapCache();globalThis.fetch=async()=>new Response(JSON.stringify(data));await runtime.loadCanonicalIdMap();}
test.after(()=>{globalThis.fetch=originalFetch});

test('known mismatched and uncertain mappings generate no product link for every helper consumer',async()=>{
 await load(map);
 for(const source of ['static_dataset','unknown']) {
  assert.equal(runtime.encyclopediaProductUrl({canonicalId:10899,nameEn:'AMIKACIN AMOUN 250MG/2ML VIAL',idSource:source}),null);
  assert.equal(runtime.encyclopediaProductUrl({canonicalId:7,nameEn:'Concor 5mg Film-Coated Tablets',idSource:source}),null);
 }
 assert.equal(runtime.resolveLiveCanonicalIdSync({nameEn:'amikacin'}),null,'name-only mapping never resolves');
});
test('explicit reviewed evidence must match label, stored mapping and destination identity',async()=>{
 const evidence={liveId:1002,sourceName:'Concor 5mg Film-Coated Tablets',targetName:'Concor 5mg Film-Coated Tablets',status:'verified',reviewed:true,evidence:'fixture: exact name and manufacturer'};
 await load({...map,verified_static_to_live:{7:evidence}});
 assert.equal(runtime.encyclopediaProductUrl({canonicalId:7,nameEn:evidence.sourceName,idSource:'static_dataset'}),'/catalog/1002');
 assert.equal(runtime.encyclopediaProductUrl({canonicalId:7,nameEn:'AMIKACIN',idSource:'static_dataset'}),null);
 await load({...map,verified_static_to_live:{7:{...evidence,targetName:'GLYSOLID SET'}}});
 assert.equal(runtime.resolveLiveCanonicalIdSync({staticId:7,nameEn:evidence.sourceName}),null);
 await load({...map,verified_static_to_live:{7:{...evidence,liveId:50693}}});
 assert.equal(runtime.resolveLiveCanonicalIdSync({staticId:7,nameEn:evidence.sourceName}),null);
});
test('live namespace preserves Concor and live IDs even in old synthetic numeric band',()=>{
 assert.equal(runtime.encyclopediaProductUrl({canonicalId:1002,idSource:'live_db'}),'/catalog/1002');
 assert.equal(runtime.encyclopediaProductUrl({canonicalId:90001,idSource:'live_db'}),'/catalog/90001');
 assert.equal(runtime.encyclopediaProductUrl({canonicalId:'NaN',idSource:'live_db'}),null);
});
test('catalog and cloud failure never returns unverified static search rows',async()=>{
 globalThis.fetch=async()=>{throw new Error('offline')};
 const page=await runtime.fetchMedicinesPage({limit:24,filters:{query:'AMIKACIN AMOUN'}});
 assert.deepEqual(page.items,[]);
 assert.equal(page.connectionError,true);
});
test('audit never equates name similarity with identity or modifies mappings',()=>{
 const source={name_en:'AMIKACIN AMOUN 250MG/2ML VIAL',manufacturer:'AMOUN'};
 assert.equal(classifyMapping(source,{name_en:'GLYSOLID SET',manufacturer:'AMOUN'}).status,'mismatch');
 assert.equal(classifyMapping(source,{name_en:source.name_en}).status,'uncertain');
 assert.equal(classifyMapping(source,{...source}).status,'verified');
 const before=JSON.stringify(map);auditMappings(map,[{canonical_id:10899,...source}],[{canonical_id:50693,name_en:'GLYSOLID SET'}]);
 assert.equal(JSON.stringify(map),before);
});
test('real shipped map cannot resolve AMIKACIN to GLYSOLID',async()=>{
 await load(JSON.parse(fs.readFileSync('apps/web/public/data/static-to-live-id-map.json','utf8')));
 assert.equal(runtime.resolveLiveCanonicalIdSync({staticId:10899,nameEn:'AMIKACIN AMOUN 250MG/2ML VIAL'}),null);
});

test('SKU fallback cannot promote static IDs into the live namespace',async()=>{
 globalThis.fetch=async()=>{throw new Error('offline')};
 assert.deepEqual(await runtime.loadStaticCatalogCandidates(),[]);
});
