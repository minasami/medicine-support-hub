import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {handleRpc} from '../src/rpc.mjs';
import {runMeteredTool,meteredAppwriteFetch,subjectKey} from '../src/mcp-governance.mjs';
import {verifyStripeEvent,fulfillStripeEvent} from '../src/mcp-billing.mjs';
process.env.MCP_USAGE_ENFORCE='true';process.env.MCP_USAGE_SUPABASE_URL='https://ledger.test';process.env.MCP_USAGE_SERVICE_ROLE_KEY='test';
const auth={user:{userId:'verified-user'}};
const json=x=>new Response(JSON.stringify(x),{headers:{'Content-Type':'application/json'}});
const original=globalThis.fetch;
test.after(()=>{globalThis.fetch=original;});
test('anonymous tool calls are blocked without any database request',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected');};
 const r=await handleRpc({id:1,method:'tools/call',params:{name:'search_medicines',arguments:{query:'test'}}});
 assert.equal(r.result.isError,true);assert.equal(calls,0);
});
test('quota denial and ledger outage fail closed before Appwrite',async()=>{
 for(const outcome of ['denied','outage']){let appwrite=0;globalThis.fetch=async url=>{if(!String(url).startsWith('https://ledger.test'))appwrite++;if(outcome==='outage')throw Error('offline');return json({allowed:false,reason:'payment_required'});};
 const r=await handleRpc({id:1,method:'tools/call',params:{name:'search_medicines',arguments:{query:'test'}}},auth);
 assert.equal(r.result.isError,true);assert.equal(appwrite,0);assert.equal(r.result.structuredContent.error,outcome==='denied'?'payment_required':'usage_unavailable');}
});
test('batch members are admitted individually; tool notifications and nested batches execute nothing',async()=>{
 let admitted=0;globalThis.fetch=async()=>{admitted++;return json({allowed:admitted<=2,reason:'payment_required'});};
 const body=Array.from({length:4},(_,id)=>({id,method:'tools/call',params:{name:'get_disclaimer'}}));
 const r=await handleRpc(body,auth);assert.equal(admitted,4);assert.equal(r.filter(x=>x.result.isError).length,2);
 await handleRpc({method:'tools/call',params:{name:'get_disclaimer'}},auth);await handleRpc([body],auth);assert.equal(admitted,4);
});
test('budget denial inside fallback search is not swallowed',async()=>{
 let appwrite=0;globalThis.fetch=async url=>{if(String(url).endsWith('mcp_admit'))return json({allowed:true});if(String(url).endsWith('mcp_reserve_read'))return json({allowed:false,reason:'platform_read_budget_exceeded'});appwrite++;return json({documents:[]});};
 const r=await handleRpc({id:1,method:'tools/call',params:{name:'search_medicines',arguments:{query:'test'}}},auth);
 assert.equal(r.result.structuredContent.error,'platform_read_budget_exceeded');assert.equal(appwrite,0);
});
test('excessive estimate arrays are rejected before admission',async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return json({allowed:true});};
 const r=await handleRpc({id:1,method:'tools/call',params:{name:'estimate_cost',arguments:{lines:Array(21).fill({query:'x'})}}},auth);
 assert.equal(r.error.code,-32602);assert.equal(calls,0);
});
test('parallel tools preserve their own subject and feature attribution',async()=>{
 const reads=[];globalThis.fetch=async(url,init)=>{if(String(url).includes('ledger.test')){if(String(url).endsWith('mcp_reserve_read'))reads.push(JSON.parse(init.body));return json({allowed:true});}return json({documents:[{$id:'1'}]});};
 await Promise.all(['a','b'].map(userId=>runMeteredTool('tool-'+userId,{}, {user:{userId}},async()=>{await meteredAppwriteFetch('https://appwrite.test/documents?queries[]='+encodeURIComponent(JSON.stringify({method:'limit',values:[2]})));return {}; })));
 assert.deepEqual(new Set(reads.map(r=>r.p_user+':'+r.p_tool)),new Set([subjectKey('a')+':tool-a',subjectKey('b')+':tool-b']));
});
test('Stripe requires signed raw body and rejects tampering and stale signatures',()=>{
 const raw=Buffer.from('{"type":"test"}'),t=Math.floor(Date.now()/1000),secret='test';
 const sig=createHmac('sha256',secret).update(`${t}.`).update(raw).digest('hex');
 assert.equal(verifyStripeEvent(raw,`t=${t},v1=${sig}`,secret).type,'test');
 assert.throws(()=>verifyStripeEvent(Buffer.from('{}'),`t=${t},v1=${sig}`,secret));
 assert.throws(()=>verifyStripeEvent(raw,`t=${t},v1=${sig}`,secret,(t+301)*1000));
});
test('unpaid checkout never grants credits; paid verified session does',async()=>{
 process.env.MCP_STRIPE_SECRET_KEY='sk_test';let grant=0;let paid=false;
 globalThis.fetch=async(url,init)=>{if(String(url).startsWith('https://api.stripe.com'))return json({id:'cs_test_1',metadata:{purpose:'mcp_request_pack',mcp_subject:'user',mcp_credits:'10',mcp_price:'price_1'},client_reference_id:'user',mode:'payment',payment_status:paid?'paid':'unpaid',status:'complete',payment_intent:{id:'pi_1',latest_charge:{}},line_items:{data:[{quantity:1,price:{id:'price_1'}}]}});grant++;return json({received:true});};
 const event={type:'checkout.session.completed',data:{object:{id:'cs_test_1'}}};await fulfillStripeEvent(event);assert.equal(grant,0);paid=true;await fulfillStripeEvent(event);assert.equal(grant,1);
});
