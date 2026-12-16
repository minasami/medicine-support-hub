import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeHandler } from '../handler.mjs';
import { withActor } from '../../aws-core/lambda/auth.mjs';
const read=p=>readFile(new URL(p,import.meta.url),'utf8');
const uid=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const cid=n=>`10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const mid=n=>`20000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const roles=['crm_manager','crm_sales','crm_rep','crm_finance','crm_inventory','crm_hr','recruiter','member','outsider'];
const event=(who,route,body,company=cid(1))=>({routeKey:route,body:body===undefined?undefined:JSON.stringify(body),queryStringParameters:{company_id:company},requestContext:{authorizer:who?{lambda:{authProvider:'appwrite',authSubject:who}}:undefined}});
const account=(company_id=cid(1))=>({company_id,name:'Synthetic clinic',account_type:'doctor',email:'private@example.test',phone:'123'});
const product=(company_id=cid(1))=>({company_id,name:'Synthetic product',disease_area:'Synthetic area',currency:'EGP',price_minor:1250});
const payload=r=>JSON.parse(r.body).data;

test('real core + CRM migrations, runtime handler and forced RLS',async t=>{
 const sql=new PGlite();
 const admin=async(q,p)=>{await sql.exec('SET SESSION AUTHORIZATION postgres');return p?sql.query(q,p):sql.exec(q);};
 // RDS built-in role stub only; IAM authentication itself is not emulated.
 await sql.exec('CREATE ROLE rds_iam NOLOGIN');
 await sql.exec(await read('../../aws-core/migrations/000-core.sql'));
 await sql.exec(await read('../migrations/001-crm.sql'));
 await sql.exec(await read('../../aws-core/migrations/005-provision-on-first-use.sql'));
 // 040/041 replace provision_user with the four-argument definition auth.mjs calls.
 await sql.exec(await read('../../aws-core/migrations/040-applicant-identity.sql'));
 await sql.exec(await read('../../aws-core/migrations/041-provision-user-fix.sql'));
 for(const n of [1,2]) await sql.query("INSERT INTO core.companies(id,kind,name,status) VALUES($1,'manufacturer',$2,'verified')",[cid(n),'Synthetic '+n]);
 for(let i=0;i<roles.length;i++){
  const n=i+1; await sql.query("INSERT INTO core.users(id,auth_provider,auth_subject) VALUES($1,'appwrite',$2)",[uid(n),roles[i]]);
  if(roles[i]==='outsider') continue;
  await sql.query('INSERT INTO core.memberships(id,user_id,company_id) VALUES($1,$2,$3)',[mid(n),uid(n),cid(1)]);
  if(roles[i]==='member') continue;
  await sql.query('INSERT INTO core.module_roles(membership_id,module,role,granted_by) VALUES($1,$2,$3,$4)',[mid(n),roles[i]==='recruiter'?'pharmalink':'crm',roles[i],uid(1)]);
 }
 const pool={connect:async()=>{await sql.exec('SET SESSION AUTHORIZATION crm_api');return{query:(q,p)=>sql.query(q,p),release(){}};}};
 const handler=makeHandler({pool,enabled:true});
 const call=(who,route,b,c)=>handler(event(who,route,b,c));
 let savedAccount;
 try{
 await t.test('anonymous denied even with forged bearer identity',async()=>{
  const e=event(null,'GET /crm/accounts');e.headers={authorization:'Bearer forged'};e.user_id=uid(1);
  assert.equal((await handler(e)).statusCode,401);
  for(const route of ['GET /crm/products','POST /crm/accounts','POST /crm/products']) assert.equal((await call(null,route,account())).statusCode,401);
 });
 await t.test('disabled backend never opens database connection',async()=>{
  const h=makeHandler({pool:{connect(){throw Error('must not connect');}},enabled:false});
  assert.equal((await h(event('crm_manager','GET /crm/accounts'))).statusCode,503);
 });
 await t.test('happy path manager creates and lists accounts/products with atomic private audit',async()=>{
  let r=await call('crm_manager','POST /crm/accounts',account());assert.equal(r.statusCode,201,r.body);savedAccount=payload(r).id;
  r=await call('crm_manager','POST /crm/products',product());assert.equal(r.statusCode,201,r.body);assert.equal(payload(r).price_minor,1250);assert.equal(payload(r).stock_quantity,0);
  for(const resource of ['accounts','products']){r=await call('crm_manager','GET /crm/'+resource);assert.equal(r.statusCode,200,r.body);assert.equal(payload(r).length,1);}
  await admin('SELECT 1'); const audits=(await sql.query('SELECT * FROM crm.audit ORDER BY action')).rows;
  assert.equal(audits.length,2);assert.ok(audits.every(x=>x.actor_id===uid(1)&&x.company_id===cid(1)));
  assert.deepEqual(audits[0].details,{});assert.deepEqual(audits[1].details,{price_minor:1250,currency:'EGP'});
  assert.ok(!JSON.stringify(audits).includes('private@example.test'));
 });
 await t.test('all six CRM roles match the #278 read/create matrix',async()=>{
  for(const role of roles.slice(0,6)){
   const canAccounts=['crm_manager','crm_sales','crm_rep','crm_finance'].includes(role);
   const canProducts=role!=='crm_hr';
   assert.equal((await call(role,'GET /crm/accounts')).statusCode,canAccounts?200:403,role);
   assert.equal((await call(role,'GET /crm/products')).statusCode,canProducts?200:403,role);
   assert.equal((await call(role,'POST /crm/accounts',account())).statusCode,['crm_manager','crm_sales'].includes(role)?201:403,role);
   assert.equal((await call(role,'POST /crm/products',product())).statusCode,['crm_manager','crm_inventory'].includes(role)?201:403,role);
  }
 });
 await t.test('Pharmalink recruiter gets no CRM; membership alone and no company grant nothing',async()=>{
  for(const who of ['recruiter','member','outsider']) for(const resource of ['accounts','products']){
   assert.equal((await call(who,'GET /crm/'+resource)).statusCode,403);
   assert.equal((await call(who,'POST /crm/'+resource,resource==='accounts'?account():product())).statusCode,403);
  }
 });
 await t.test('cross-company reads and writes denied',async()=>{
  for(const resource of ['accounts','products']){
   assert.equal((await call('crm_manager','GET /crm/'+resource,undefined,cid(2))).statusCode,403);
   assert.equal((await call('crm_manager','POST /crm/'+resource,resource==='accounts'?account(cid(2)):product(cid(2)))).statusCode,403);
  }
 });
 await t.test('revoked membership and role denied on the next request',async()=>{
  await admin("UPDATE core.memberships SET status='revoked',revoked_at=now() WHERE id=$1",[mid(1)]);
  assert.equal((await call('crm_manager','GET /crm/accounts')).statusCode,403);
  assert.equal((await call('crm_manager','POST /crm/products',product())).statusCode,403);
  await admin("UPDATE core.memberships SET status='confirmed',revoked_at=NULL WHERE id=$1",[mid(1)]);
  await admin('UPDATE core.module_roles SET revoked_at=now() WHERE membership_id=$1',[mid(1)]);
  assert.equal((await call('crm_manager','GET /crm/products')).statusCode,403);
  await admin('UPDATE core.module_roles SET revoked_at=NULL WHERE membership_id=$1',[mid(1)]);
 });
 await t.test('inactive user and unverified company denied',async()=>{
  await admin('UPDATE core.users SET is_active=false WHERE id=$1',[uid(1)]);
  assert.equal((await call('crm_manager','GET /crm/accounts')).statusCode,403);
  await admin('UPDATE core.users SET is_active=true WHERE id=$1',[uid(1)]);
  await admin("UPDATE core.companies SET status='suspended' WHERE id=$1",[cid(1)]);
  assert.equal((await call('crm_manager','GET /crm/accounts')).statusCode,403);
  await admin("UPDATE core.companies SET status='verified' WHERE id=$1",[cid(1)]);
 });
 await t.test('input cannot forge actors, stock, legacy IDs or roles; money is integer minor units',async()=>{
  for(const extra of [{created_by:uid(2)},{roles:['crm_manager']},{legacy_id:'x'},{stock_quantity:100}]) assert.equal((await call('crm_manager','POST /crm/products',{...product(),...extra})).statusCode,400);
  for(const price of [-1,1.25,1000000001,'1250']) assert.equal((await call('crm_manager','POST /crm/products',{...product(),price_minor:price})).statusCode,400);
  const e=event('crm_manager','POST /crm/accounts');e.body='{';assert.equal((await handler(e)).statusCode,400);
  assert.equal((await call('crm_manager','GET /crm/accounts',undefined,"x' OR true--")).statusCode,400);
  const name="Clinic'); DROP TABLE crm.accounts; --";
  const r=await call('crm_manager','POST /crm/accounts',{...account(),name});assert.equal(r.statusCode,201,r.body);assert.equal(payload(r).name,name);
 });
 await t.test('direct SQL RLS hides anonymous, foreign-company and recruiter data and prevents writes',async()=>{
  await sql.exec('SET SESSION AUTHORIZATION crm_api');
  for(const actor of ['',uid(7),uid(9)]){
   await sql.query("SELECT set_config('msh.user_id',$1,false)",[actor]);
   for(const table of ['accounts','products']) assert.equal((await sql.query('SELECT * FROM crm.'+table)).rows.length,0);
   await assert.rejects(sql.query('INSERT INTO crm.accounts(company_id,name,account_type) VALUES($1,$2,$3)',[cid(1),'x','doctor']),e=>e.code==='42501');
  }
  await sql.query("SELECT set_config('msh.user_id',$1,false)",[uid(1)]);
  await assert.rejects(sql.query('INSERT INTO crm.products(company_id,name,currency,price_minor) VALUES($1,$2,$3,$4)',[cid(2),'x','EGP',1]),e=>e.code==='42501');
  assert.equal((await sql.query('SELECT * FROM crm.accounts WHERE company_id=$1',[cid(2)])).rows.length,0);
  for(const q of ['UPDATE crm.accounts SET name=\'hacked\'','DELETE FROM crm.products','INSERT INTO crm.audit(company_id,actor_id,action,entity_id) VALUES (NULL,NULL,\'x\',NULL)','UPDATE crm.audit SET action=\'x\'','DELETE FROM crm.audit','SET ROLE crm_owner','SET ROLE core_owner','SELECT * FROM core.users','SELECT * FROM core.companies','SELECT * FROM core.memberships','SELECT * FROM core.module_roles','SELECT * FROM core.external_ids','SELECT * FROM core.audit','UPDATE core.module_roles SET revoked_at=NULL']) await assert.rejects(sql.query(q),e=>e.code==='42501',q);
  await assert.rejects(sql.query('INSERT INTO crm.products(company_id,name,currency,price_minor,stock_quantity) VALUES($1,$2,$3,$4,$5)',[cid(1),'x','EGP',1,100]),e=>e.code==='42501');
  await sql.query("SELECT set_config('msh.user_id','',false)");
 });
 await t.test('failed insert rolls back; actor context does not leak between pooled requests',async()=>{
  await admin('SELECT 1');
  const before=(await sql.query('SELECT count(*)::int AS n FROM crm.audit')).rows[0].n;
  await assert.rejects(withActor(pool,event('crm_manager','POST /crm/accounts'),async db=>{
   await db.query('INSERT INTO crm.accounts(company_id,name,account_type) VALUES($1,$2,$3)',[cid(1),'Rolled back account','doctor']);
   await db.query('INSERT INTO crm.products(company_id,name,currency,price_minor) VALUES($1,$2,$3,$4)',[cid(1),'Invalid price','EGP',-1]);
  }),e=>e.code==='23514');
  await admin('SELECT 1');
  assert.equal((await sql.query('SELECT count(*)::int AS n FROM crm.audit')).rows[0].n,before);
  assert.equal((await sql.query('SELECT id FROM crm.accounts WHERE name=$1',['Rolled back account'])).rows.length,0);
  assert.equal((await call('crm_manager','POST /crm/accounts',{...account(),name:''})).statusCode,400);
  await sql.exec('SET SESSION AUTHORIZATION crm_api');
  assert.equal((await sql.query('SELECT core.current_user_id() AS id')).rows[0].id,null);
  assert.equal((await sql.query('SELECT * FROM crm.accounts')).rows.length,0);
  assert.equal((await call('crm_sales','GET /crm/accounts')).statusCode,200);
  assert.equal((await sql.query('SELECT core.current_user_id() AS id')).rows[0].id,null);
 });
 await t.test('role flags, IAM membership, FK ownership and FORCE RLS are real catalog properties',async()=>{
  await admin('SELECT 1');
  const r=(await sql.query("SELECT rolcanlogin,rolsuper,rolbypassrls,rolinherit,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname='crm_api'")).rows[0];
  assert.deepEqual(r,{rolcanlogin:true,rolsuper:false,rolbypassrls:false,rolinherit:false,rolcreaterole:false,rolcreatedb:false});
  const tables=(await sql.query("SELECT relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) owner FROM pg_class WHERE relnamespace='crm'::regnamespace AND relkind='r'")).rows;
  assert.equal(tables.length,3);assert.ok(tables.every(x=>x.relrowsecurity&&x.relforcerowsecurity&&x.owner==='crm_owner'));
  assert.equal((await sql.query("SELECT pg_has_role('crm_api','rds_iam','MEMBER') ok")).rows[0].ok,true);
  const owner=(await sql.query("SELECT rolcanlogin FROM pg_roles WHERE rolname='crm_owner'")).rows[0];assert.equal(owner.rolcanlogin,false);
  assert.equal((await sql.query('SELECT created_by FROM crm.accounts WHERE id=$1',[savedAccount])).rows[0].created_by,uid(1));
 });
 }finally{await sql.close();}
});
