import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const hash=b=>createHash('sha256').update(b).digest('hex');
export function encrypt(bytes,key,aad){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(aad));const b=Buffer.concat([c.update(bytes),c.final()]);return Buffer.concat([iv,c.getAuthTag(),b]);}
export function decrypt(b,key,aad){const c=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));c.setAuthTag(b.subarray(12,28));c.setAAD(Buffer.from(aad));return Buffer.concat([c.update(b.subarray(28)),c.final()]);}
export async function* pages(get,endpoint,field,{metadata=false,maxRows=1000000}={}){
 let cursor=null,count=0,total=null;const seen=new Set();
 while(true){
  const q=[{method:'limit',values:[100]}];
  if(metadata)q.push({method:'offset',values:[count]});
  else {q.push({method:'orderAsc',attribute:'$id'});if(cursor)q.push({method:'cursorAfter',values:[cursor]});}
  const body=await get(endpoint,q),rows=body[field];
  if(!Array.isArray(rows)||!Number.isSafeInteger(body.total))throw new Error('Invalid export page');
  total??=body.total;if(body.total!==total)throw new Error('Source count changed; export in a quiet window');
  for(const row of rows){const id=metadata?row.key:row.$id;if(!id||seen.has(id))throw new Error('Duplicate/missing source ID');seen.add(id);}
  count+=rows.length;if(count>maxRows)throw new Error('Export row ceiling exceeded');
  if(rows.length)yield rows;if(count===total)break;
  if(!rows.length||count>total)throw new Error('Incomplete export');
  if(!metadata){const next=rows.at(-1).$id;if(next===cursor)throw new Error('Cursor did not advance');cursor=next;}
 }
}
export async function exportBackup(dir,{get,key,project}){
 await fs.mkdir(dir,{recursive:false,mode:0o700});
 const m={format:1,id:randomUUID(),project,startedAt:new Date().toISOString(),consistency:'nontransactional API export; use a write-quiescent window',chunks:[]};let seq=0;
 async function save(kind,database,collection,rows){const name=`chunk-${String(seq++).padStart(6,'0')}.bin`;const b=encrypt(Buffer.from(JSON.stringify({kind,database,collection,rows})),key,`${m.id}:${name}`);await fs.writeFile(path.join(dir,name),b,{mode:0o600,flag:'wx'});m.chunks.push({name,sha256:hash(b),count:rows.length,kind});}
 for await(const dbs of pages(get,'/databases','databases')){
  await save('databases',null,null,dbs);
  for(const db of dbs){
   if(!['legacy','tablesdb'].includes(db.type))throw new Error(`Unsupported database type: ${db.type}`);
   const table=db.type==='tablesdb',prefix=table?'/tablesdb':'/databases',container=table?'tables':'collections',data=table?'rows':'documents';
   const dbPath=`${prefix}/${encodeURIComponent(db.$id)}/${container}`;
   for await(const cols of pages(get,dbPath,container)){
    await save(container,db.$id,null,cols);
    for(const col of cols){const base=`${dbPath}/${encodeURIComponent(col.$id)}`;
     for(const meta of [table?'columns':'attributes','indexes'])for await(const rows of pages(get,`${base}/${meta}`,meta,{metadata:true}))await save(meta,db.$id,col.$id,rows);
     for await(const rows of pages(get,`${base}/${data}`,data))await save(data,db.$id,col.$id,rows);
    }
   }
  }
 }
 m.completedAt=new Date().toISOString();await fs.writeFile(path.join(dir,'manifest.bin'),encrypt(Buffer.from(JSON.stringify(m)),key,'msh-backup-manifest-v1'),{mode:0o600,flag:'wx'});return m;
}
export async function verifyBackup(dir,key){
 const m=JSON.parse(decrypt(await fs.readFile(path.join(dir,'manifest.bin')),key,'msh-backup-manifest-v1'));
 if(m.format!==1||!m.completedAt||!Array.isArray(m.chunks))throw new Error('Incomplete backup');const names=new Set();
 for(const c of m.chunks){if(!/^chunk-\d{6}\.bin$/.test(c.name)||names.has(c.name))throw new Error('Invalid chunk name');names.add(c.name);const b=await fs.readFile(path.join(dir,c.name));if(hash(b)!==c.sha256)throw new Error('Backup checksum mismatch');const p=JSON.parse(decrypt(b,key,`${m.id}:${c.name}`));if(p.rows?.length!==c.count||p.kind!==c.kind)throw new Error('Backup count mismatch');}
 return m;
}
export const SCHEMA_SQL=`
create schema if not exists msh_appwrite_backup;
revoke all on schema msh_appwrite_backup from public;
create table if not exists msh_appwrite_backup.runs(id uuid primary key,project text not null,manifest bytea not null,completed_at timestamptz not null,verified_at timestamptz);
create table if not exists msh_appwrite_backup.chunks(run_id uuid references msh_appwrite_backup.runs(id),name text,sha256 text not null,payload bytea not null,primary key(run_id,name));
alter table msh_appwrite_backup.runs enable row level security;
alter table msh_appwrite_backup.chunks enable row level security;
revoke all on all tables in schema msh_appwrite_backup from public;
do $$ declare r text; begin foreach r in array array['anon','authenticated'] loop if exists(select 1 from pg_roles where rolname=r) then execute format('revoke all on schema msh_appwrite_backup from %I',r);execute format('revoke all on all tables in schema msh_appwrite_backup from %I',r);end if;end loop;end $$;
`;
export async function importBackup(dir,key,client){
 const m=await verifyBackup(dir,key),manifest=await fs.readFile(path.join(dir,'manifest.bin'));await client.query('begin');
 try{
  await client.query(SCHEMA_SQL);const existing=await client.query('select id from msh_appwrite_backup.runs where id=$1',[m.id]);
  if(!existing.rows.length){await client.query('insert into msh_appwrite_backup.runs(id,project,manifest,completed_at) values($1,$2,$3,$4)',[m.id,m.project,manifest,m.completedAt]);for(const c of m.chunks)await client.query('insert into msh_appwrite_backup.chunks values($1,$2,$3,$4)',[m.id,c.name,c.sha256,await fs.readFile(path.join(dir,c.name))]);}
  const stored=await client.query('select name,payload from msh_appwrite_backup.chunks where run_id=$1 order by name',[m.id]);if(stored.rows.length!==m.chunks.length)throw new Error('Destination count mismatch');
  for(const row of stored.rows){const c=m.chunks.find(c=>c.name===row.name);if(!c||hash(row.payload)!==c.sha256)throw new Error('Destination checksum mismatch');}
  const saved=await client.query('select manifest from msh_appwrite_backup.runs where id=$1',[m.id]);if(!Buffer.from(saved.rows[0].manifest).equals(manifest))throw new Error('Destination manifest mismatch');
  await client.query('update msh_appwrite_backup.runs set verified_at=now() where id=$1',[m.id]);await client.query('commit');return {id:m.id,chunks:m.chunks.length};
 }catch(e){await client.query('rollback');throw e;}
}
async function main(){
 const [cmd,dir]=process.argv.slice(2);if(!dir)throw new Error('Usage: node backup.mjs export|verify|import|recover DIRECTORY');
 const key=Buffer.from(process.env.APPWRITE_BACKUP_KEY_BASE64||'','base64');if(key.length!==32)throw new Error('Securely retained 32-byte APPWRITE_BACKUP_KEY_BASE64 required');
 if(cmd==='export'){
  const project=process.env.APPWRITE_PROJECT_ID,token=process.env.APPWRITE_BACKUP_API_KEY,base=process.env.APPWRITE_ENDPOINT||'https://fra.cloud.appwrite.io/v1';
  if(!project||!token||new URL(base).protocol!=='https:')throw new Error('Read-only source credentials and HTTPS required');
  const get=async(endpoint,queries)=>{const url=new URL(base+endpoint);for(const q of queries)url.searchParams.append('queries[]',JSON.stringify(q));const r=await fetch(url,{signal:AbortSignal.timeout(30000),headers:{'X-Appwrite-Project':project,'X-Appwrite-Key':token}});if(!r.ok)throw new Error(`Export stopped at HTTP ${r.status}; no automatic quota retry`);return r.json();};
  const m=await exportBackup(dir,{get,key,project});console.log(JSON.stringify({id:m.id,chunks:m.chunks.length}));
 }else if(cmd==='verify'){const m=await verifyBackup(dir,key);console.log(JSON.stringify({id:m.id,verified:true}));
 }else if(cmd==='import'){
  const {Client}=await import('pg');let failed=false;
  for(const name of ['SUPABASE_BACKUP_DATABASE_URL','NEON_BACKUP_DATABASE_URL']){
   if(!process.env[name]){failed=true;console.error(`${name}: missing`);continue;}
   const url=new URL(process.env[name]);if(url.searchParams.get('sslmode')!=='verify-full')throw new Error('Destination URL requires sslmode=verify-full');
   const client=new Client({connectionString:url.href,connectionTimeoutMillis:15000});
   try{await client.connect();console.log(JSON.stringify({target:name,...await importBackup(dir,key,client)}));}catch{failed=true;console.error(`${name}: import failed; retry this archive after resolving access`);}finally{await client.end();}
  }if(failed)process.exitCode=1;
 }else if(cmd==='recover'){
  const {Client}=await import('pg'),url=new URL(process.env.BACKUP_RECOVERY_DATABASE_URL||'');if(url.searchParams.get('sslmode')!=='verify-full')throw new Error('Recovery requires verified TLS');const id=process.env.BACKUP_RUN_ID;if(!id)throw new Error('BACKUP_RUN_ID required');
  const client=new Client({connectionString:url.href});await client.connect();
  try{await fs.mkdir(dir,{mode:0o700});const r=await client.query('select manifest from msh_appwrite_backup.runs where id=$1 and verified_at is not null',[id]);if(r.rows.length!==1)throw new Error('Verified run not found');await fs.writeFile(path.join(dir,'manifest.bin'),r.rows[0].manifest,{mode:0o600,flag:'wx'});
   const rows=await client.query('select name,payload from msh_appwrite_backup.chunks where run_id=$1',[id]);for(const row of rows.rows){if(!/^chunk-\d{6}\.bin$/.test(row.name))throw new Error('Invalid stored filename');await fs.writeFile(path.join(dir,row.name),row.payload,{mode:0o600,flag:'wx'});}const m=await verifyBackup(dir,key);console.log(JSON.stringify({recovered:m.id,verified:true}));
  }finally{await client.end();}
 }else throw new Error('Unknown command');
}
if(process.argv[1]===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
