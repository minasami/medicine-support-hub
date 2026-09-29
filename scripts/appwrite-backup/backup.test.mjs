import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {encrypt,decrypt,pages,exportBackup,verifyBackup,importBackup} from './backup.mjs';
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
