// Read-only export of public (read("any")) catalog tables via anonymous Appwrite REST. No key, no writes.
import fs from 'node:fs'; import zlib from 'node:zlib';
const E='https://fra.cloud.appwrite.io/v1', P='6a54ac3a00272c02d6e0', DB='medicine_support_hub';
const TABLES=(process.argv[2]||'medicines,company_profiles,company_portfolios,medicine_facets,pharmacy_inventory_items,manufacturer_stock_batches,manufacturer_stock_lots,platform_taxonomy,catalog_quality_flags,pair_interest').split(',');
const q=o=>'queries[]='+encodeURIComponent(JSON.stringify(o));
fs.mkdirSync('out',{recursive:true});
for (const t of TABLES){
  let cursor=null, rows=[];
  for(;;){
    const qs=[q({method:'limit',values:[1000]}),q({method:'orderAsc',attribute:'$id'})]; if(cursor) qs.push(q({method:'cursorAfter',values:[cursor]}));
    let r; for(let i=0;i<5;i++){ r=await fetch(`${E}/databases/${DB}/collections/${t}/documents?${qs.join('&')}`,{headers:{'X-Appwrite-Project':P}}); if(r.ok)break; await new Promise(s=>setTimeout(s,2000*(i+1))); }
    if(!r.ok){ console.error(t,'HTTP',r.status,(await r.text()).slice(0,200)); break; }
    const d=await r.json(); rows.push(...d.documents); if(d.documents.length<1000)break; cursor=d.documents.at(-1).$id;
  }
  fs.writeFileSync(`out/${t}.json.gz`, zlib.gzipSync(JSON.stringify(rows)));
  console.log(t, rows.length, new Date().toISOString());
}
