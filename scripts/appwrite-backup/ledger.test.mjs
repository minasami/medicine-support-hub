import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const sql=await fs.readFile(new URL('../../supabase/migrations/20260928172036_mcp_durable_quota_and_credits.sql',import.meta.url),'utf8');
test('SQL ledger enforces quotas, durable credits, webhook idempotency, and refund ordering',async()=>{
 const db=new PGlite();
 try{
  await db.exec('create role anon;create role authenticated;create role service_role;');await db.exec(sql);
  await db.exec('update public.mcp_policy set enabled=true,free_monthly=2,per_minute=100,read_budget=3');
  const admit=(user,id=randomUUID())=>db.query("select public.mcp_admit($1,'search_medicines',$2,'tool') r",[user,id]).then(r=>r.rows[0].r);
  const results=await Promise.all(Array.from({length:12},()=>admit('u')));assert.equal(results.filter(r=>r.allowed).length,2);
  await db.query("select public.mcp_grant_pack('cs_1','u','pi_1','price_1',2)");
  await db.query("select public.mcp_grant_pack('cs_1','u','pi_1','price_1',2)");
  const id=randomUUID();assert.equal((await admit('u',id)).allowed,true);
  const read=units=>db.query("select public.mcp_reserve_read('u',$1,'search_medicines',$2) r",[id,units]).then(r=>r.rows[0].r);
  assert.equal((await read(2)).allowed,true);assert.equal((await read(2)).reason,'platform_read_budget_exceeded');
  await db.query("select public.mcp_revoke_pack('pi_1')");assert.equal((await admit('u')).reason,'payment_required');
  await db.query("select public.mcp_revoke_pack('pi_2')");await db.query("select public.mcp_grant_pack('cs_2','u','pi_2','price_1',50)");assert.equal((await admit('u')).reason,'payment_required');
  const perms=await db.query("select has_function_privilege('anon','public.mcp_grant_pack(text,text,text,text,integer)','execute') allowed");assert.equal(perms.rows[0].allowed,false);
  await db.exec("update public.mcp_accounts set period='2000-01-01' where subject='u'");assert.equal((await admit('u')).allowed,true);
  await db.exec('update public.mcp_policy set enabled=false');assert.equal((await admit('u')).reason,'usage_disabled');
 }finally{await db.close();}
});
