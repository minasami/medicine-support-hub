import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const path = 'apps/web/src/lib/soul-company-parties.ts';
const js = ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const context = { exports: {} }; vm.runInNewContext(js, context);
const split = context.exports.soulCompanyParties;
for (const [input, expected] of [['MEDCARE > SOUL PHARMA','Med-Care'],['EVITA FOR COSMETICS > SOUL PHARMA','Evita for Cosmetics'],['SMARTEC > SOULPHARMA','Smartec'],['SMARTEC FOR COSMETIC > SOUL PHARMA','Smartec'],['ORGANIX > SOUL PHARMA','Organix']]) {
 test(input, () => { const parties=split(input); assert.equal(parties.length,2); assert.equal(parties[0].name,expected); assert.equal(parties[0].role,'toll_manufacturer'); assert.equal(parties[1].name,'Soul Pharma'); assert.equal(parties[1].role,'trademark_owner'); });
}
test('unknown and unrelated relationships remain unchanged',()=>{for(const name of ['Soul Pharma unrelated','OTHER > SOUL PHARMA','Smartec > Other','MEDCARE > OTHER > SOUL PHARMA']) assert.equal(split(name),null);});
test('standalone owner is not labelled a manufacturer',()=>assert.equal(split('Soul Pharma')[0].role,'trademark_owner'));

test('directory consolidates five labels without duplicating an owner product', () => {
 const source = fs.readFileSync('apps/web/src/lib/patient-auth.tsx','utf8');
 const fn = source.slice(source.indexOf('function getEgyptianCompanies()'), source.indexOf('\nif (typeof window', source.indexOf('function getEgyptianCompanies()')));
 const rows=['MEDCARE > SOUL PHARMA','EVITA FOR COSMETICS > SOUL PHARMA','SMARTEC > SOULPHARMA','SMARTEC FOR COSMETIC > SOUL PHARMA','ORGANIX > SOUL PHARMA'].map((manufacturer,i)=>({canonical_id:i+1,manufacturer,raw_manufacturer:manufacturer,name_en:'Product '+i}));
 const ctx={soulCompanyParties:split,EGYPTIAN_MEDICINES:rows,FALLBACK_MEDICINES:[],cachedCompanies:null};
 vm.runInNewContext(ts.transpileModule(fn+';result=getEgyptianCompanies();',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,ctx);
 assert.equal(ctx.result.length,5);
 const soul=ctx.result.find(c=>c.company_slug==='soul-pharma');
 assert.equal(soul.product_count,5); assert.equal(soul.official_verified,false);
 assert.equal(ctx.result.find(c=>c.company_slug==='smartec').product_count,2);
 assert.equal(ctx.result.some(c=>c.company_name.includes('>')),false);
});
