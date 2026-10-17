import fs from 'node:fs'; import zlib from 'node:zlib'; import { execFileSync } from 'node:child_process';
const inv = (p) => { fs.writeFileSync('/tmp/ev.json', JSON.stringify(p)); execFileSync('aws', ['lambda','invoke','--function-name','meds-hub-catalog-loader','--cli-binary-format','raw-in-base64-out','--cli-read-timeout','900','--payload','file:///tmp/ev.json','/tmp/out.json'], { stdio: 'pipe' }); const r = fs.readFileSync('/tmp/out.json','utf8'); if (r.includes('errorMessage')) throw new Error(r); return JSON.parse(r); };
console.log(inv({ op: 'init' }));
const res = {};
for (const t of process.argv.slice(2)) {
  const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(`export/out/${t}.json.gz`)));
  const N = 4000; let n = 0;
  for (let i = 0; i < Math.max(rows.length, 1); i += N) {
    const data = zlib.gzipSync(JSON.stringify(rows.slice(i, i + N))).toString('base64');
    n += inv({ op: 'chunk', table: t, reset: i === 0, data }).inserted;
  }
  const f = inv({ op: 'finalize', table: t });
  res[t] = { export: rows.length, inserted: n, dbCount: f[t] }; console.log(t, res[t]);
}
fs.writeFileSync('load-result.json', JSON.stringify(res, null, 1));
