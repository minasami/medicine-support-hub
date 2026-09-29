import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes,createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {PGlite} from '@electric-sql/pglite';
import {encrypt,decrypt,pages,medicineArchivePages,exportBackup,verifyBackup,importBackup} from './backup.mjs';
const key=randomBytes(32);
const records=[{$id:'a',$permissions:['read("user:u")'],name:'دواء',is_hidden:true},{$id:'b',nested:{x:[1,2]}}];
function fakeSource(endpoint){
 if(endpoint==='/databases')return {total:1,databases:[{$id:'db',type:'legacy'}]};
 if(endpoint.endsWith('/collections'))return {total:1,collections:[{$id:'c',$permissions:[],documentSecurity:true}]};
 if(endpoint.endsWith('/attributes'))return {total:1,attributes:[{key:'name',type:'string'}]};
 if(endpoint.endsWith('/indexes'))return {total:0,indexes:[]};
 return {total:records.length,documents:records};
}
test('encrypted full archive round-trips IDs, permissions and hidden records; tampering fails',async()=>{
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'backup-test-')),dir=path.join(parent,'run');
 try{const m=await exportBackup(dir,{get:fakeSource,key,project:'test'});assert.equal((await verifyBackup(dir,key)).id,m.id);
 const c=m.chunks.find(c=>c.kind==='documents'),bytes=await fs.readFile(path.join(dir,c.name));
 assert.deepEqual(JSON.parse(decrypt(bytes,key,`${m.id}:${c.name}`)).rows,records);
 assert.throws(()=>decrypt(bytes,randomBytes(32),`${m.id}:${c.name}`));bytes[30]^=1;await fs.writeFile(path.join(dir,c.name),bytes);
 await assert.rejects(verifyBackup(dir,key),/checksum/);
 }finally{await fs.rm(parent,{recursive:true});}
});
test('changing totals, duplicate IDs and stalled pagination cannot become completed backups',async()=>{
 for(const bad of ['count','duplicate','empty']){
  let n=0;const get=()=>{n++;return n===1?{total:2,documents:[{$id:'a'}]}:bad==='count'?{total:3,documents:[{$id:'b'}]}:bad==='duplicate'?{total:2,documents:[{$id:'a'}]}:{total:2,documents:[]};};
  await assert.rejects(async()=>{for await(const row of pages(get,'/documents','documents')){};});
 }
});
test('Postgres import verifies actual stored bytes, is repeatable, and keeps backup tables private',async()=>{
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'backup-db-')),dir=path.join(parent,'run');const db=new PGlite();
 const client={query:async(sql,args)=>args?db.query(sql,args):((await db.exec(sql)).at(-1)||{rows:[]})};
 try{
  await db.exec('create role anon; create role authenticated;');const m=await exportBackup(dir,{get:fakeSource,key,project:'test'});
  await importBackup(dir,key,client);await importBackup(dir,key,client);
  const count=await db.query('select count(*)::int n from msh_appwrite_backup.chunks');assert.equal(count.rows[0].n,m.chunks.length);
  const perms=await db.query("select has_schema_privilege('anon','msh_appwrite_backup','usage') allowed");assert.equal(perms.rows[0].allowed,false);
  await db.query("update msh_appwrite_backup.chunks set payload=$1 where name=$2",[Buffer.from('corrupt'),m.chunks[0].name]);
  await assert.rejects(importBackup(dir,key,client),/checksum/);
 }finally{await db.close();await fs.rm(parent,{recursive:true});}
});

test('weekly medicine archive is checksum-verified and can replace a live collection scan',async()=>{
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'backup-med-')),raw=path.join(parent,'med.ndjson.gz'),manifest=path.join(parent,'med.manifest.json');
 const lines=records.map(r=>JSON.stringify(r)+'\n').join('');
 await fs.writeFile(raw,gzipSync(Buffer.from(lines)));
 await fs.writeFile(manifest,JSON.stringify({
  format:1,database_id:'medicine_support_hub',collection_id:'medicines',
  document_count:records.length,ndjson_sha256:createHash('sha256').update(lines).digest('hex')
 }));
 try{
  const pagesOut=[];for await(const p of medicineArchivePages(raw,manifest,1))pagesOut.push(...p);
  assert.deepEqual(pagesOut,records);
  const bad=JSON.parse(await fs.readFile(manifest,'utf8'));bad.ndjson_sha256='0'.repeat(64);
  await fs.writeFile(manifest,JSON.stringify(bad));
  await assert.rejects(async()=>{for await(const p of medicineArchivePages(raw,manifest,1)){}},/checksum/);
 }finally{await fs.rm(parent,{recursive:true});}
});
test('excluded databases are not persisted in an encrypted run',async()=>{
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'backup-exclude-')),dir=path.join(parent,'run');
 const get=(endpoint)=>{
  if(endpoint==='/databases')return {total:2,databases:[{$id:'prod',type:'legacy'},{$id:'test',type:'legacy'}]};
  if(endpoint.includes('/prod/collections'))return {total:0,collections:[]};
  throw new Error('excluded database should never be traversed');
 };
 try{
  const m=await exportBackup(dir,{get,key,project:'test',excludeDatabases:['test']});
  assert.deepEqual(m.excludedDatabases,['test']);
  const dbChunk=m.chunks.find(c=>c.kind==='databases');
  const payload=JSON.parse(decrypt(await fs.readFile(path.join(dir,dbChunk.name)),key,`${m.id}:${dbChunk.name}`));
  assert.deepEqual(payload.rows.map(r=>r.$id),['prod']);
 }finally{await fs.rm(parent,{recursive:true});}
});


test('mixed legacy and TablesDB export reuses medicine archive and traverses table rows', async () => {
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'backup-mixed-')),dir=path.join(parent,'run');
 const raw=path.join(parent,'med.ndjson.gz'),manifestPath=path.join(parent,'med.manifest.json');
 const medicineRows=[{$id:'med_1',$permissions:['read("any")'],name_en:'One'},{$id:'med_2',$permissions:['read("any")'],name_en:'Two'}];
 const lines=medicineRows.map(r=>JSON.stringify(r)+'\n').join('');
 await fs.writeFile(raw,gzipSync(Buffer.from(lines)));
 await fs.writeFile(manifestPath,JSON.stringify({
  format:1,database_id:'medicine_support_hub',collection_id:'medicines',
  document_count:medicineRows.length,ndjson_sha256:createHash('sha256').update(lines).digest('hex')
 }));
 const calls=[];
 const get=async(endpoint)=>{
  calls.push(endpoint);
  if(endpoint==='/databases') return {total:2,databases:[
   {$id:'medicine_support_hub',type:'legacy',name:'main'},
   {$id:'table_db',type:'tablesdb',name:'tables'}
  ]};
  if(endpoint==='/databases/medicine_support_hub/collections') return {total:1,collections:[{$id:'medicines'}]};
  if(endpoint==='/databases/medicine_support_hub/collections/medicines/attributes') return {total:1,attributes:[{key:'name_en'}]};
  if(endpoint==='/databases/medicine_support_hub/collections/medicines/indexes') return {total:0,indexes:[]};
  if(endpoint==='/tablesdb/table_db/tables') return {total:1,tables:[{$id:'events'}]};
  if(endpoint==='/tablesdb/table_db/tables/events/columns') return {total:1,columns:[{key:'event_type'}]};
  if(endpoint==='/tablesdb/table_db/tables/events/indexes') return {total:0,indexes:[]};
  if(endpoint==='/tablesdb/table_db/tables/events/rows') return {total:1,rows:[{$id:'row_1',event_type:'created'}]};
  if(endpoint.endsWith('/medicines/documents')) throw new Error('medicine collection was reread');
  throw new Error('unexpected endpoint '+endpoint);
 };
 try{
  const m=await exportBackup(dir,{get,key,project:'test',medicineArchive:{archivePath:raw,manifestPath}});
  assert.ok(m.reusedSources.some(s=>s.database==='medicine_support_hub'&&s.collection==='medicines'&&s.count===2));
  assert.equal(calls.some(x=>x.endsWith('/medicines/documents')),false);
  assert.equal(calls.includes('/tablesdb/table_db/tables/events/rows'),true);
  assert.equal((await verifyBackup(dir,key)).id,m.id);
 }finally{await fs.rm(parent,{recursive:true});}
});
