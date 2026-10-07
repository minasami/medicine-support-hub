const API='https://t8s0eaytq4.execute-api.us-east-1.amazonaws.com/v1/databases/medicine_support_hub/collections/medicines/documents?';
const q=o=>'queries[]='+encodeURIComponent(JSON.stringify(o));
const terms=['panadol','augmentin','omeprazole 20','vitamin c','pan','بانادول','فيتامين','مضاد حيوي','شراب','بان'];
const url=t=>API+[q({method:'search',attribute:/[\u0600-\u06FF]/.test(t)?'name_ar':'name_en',values:[t]}),q({method:'orderDesc',attribute:'search_score'}),q({method:'limit',values:[24]})].join('&');
const time=async t=>{const s=performance.now();const r=await fetch(url(t)+(process.env.BUST?'&_='+Math.random():''));await r.text();if(r.status!==200)console.log('status',r.status,t);return performance.now()-s;};
const pct=(a,p)=>{a=[...a].sort((x,y)=>x-y);return Math.round(a[Math.min(a.length-1,Math.floor(p*a.length))])};
const all={en:[],ar:[]};const per=[];
for(const t of terms){await time(t);const xs=[];for(let i=0;i<Number(process.argv[2]||5);i++)xs.push(await time(t));per.push(`${t}:${pct(xs,.5)}`);all[/[\u0600-\u06FF]/.test(t)?'ar':'en'].push(...xs);}
console.log('per-term p50 ms:',per.join('  '));
for(const k of ['en','ar'])console.log(`warm ${k}: n=${all[k].length} p50=${pct(all[k],.5)} p95=${pct(all[k],.95)}`);
