// Runs the original Appwrite edge-api handler (functions/edge-api/src/main.js, unmodified, with node-appwrite
// stubbed so nothing calls Appwrite) and the Lambda port on the same sample requests, and diffs status + body.
// ts is dropped; /version region/runtime differ by design (fra/node-18 vs us-east-1/Lambda) so only keys are compared.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs"; import { join, dirname } from "node:path";
import { tmpdir } from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "../../../functions/edge-api/src/main.js"), "utf8")
  .replace(/import \{[^}]+\} from "node-appwrite";/, 'const Client=null,Databases=null,Query=null;');
const d = mkdtempSync(join(tmpdir(), "edge-")); writeFileSync(join(d, "orig.mjs"), src);
const orig = (await import(pathToFileURL(join(d, "orig.mjs")))).default;
const { handler } = await import(pathToFileURL(join(here, "../edge/index.mjs")));
const runOrig = async ({ method, path, query = {}, body }) => {
  let out; const res = { json: (b, s = 200) => (out = { status: s, body: b }), empty: () => (out = { status: 204, body: {} }) };
  await orig({ req: { method, path, query, headers: {}, body: body ? JSON.stringify(body) : "" }, res, log() {}, error() {} });
  return out;
};
// Optional: node edge-parity.mjs https://<api>/edge  -> compare the original against the deployed Lambda instead.
const REMOTE = process.argv[2]?.replace(/\/$/, "");
const runNew = async ({ method, path, query = {}, body }) => {
  if (REMOTE) {
    const qs = new URLSearchParams(query).toString();
    const r = await fetch(REMOTE + path + (qs ? "?" + qs : ""), { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text();
    return { status: r.status, body: r.status === 204 ? {} : JSON.parse(t) };
  }
  const r = await handler({ rawPath: "/edge" + path, queryStringParameters: query, requestContext: { http: { method } }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.statusCode, body: r.statusCode === 204 ? {} : JSON.parse(r.body) };
};
const strip = (b, keysOnly) => { const c = { ...b }; delete c.ts; return keysOnly ? Object.keys(c).sort() : c; };
const cases = [
  { method: "GET", path: "/" }, { method: "GET", path: "/health" }, { method: "OPTIONS", path: "/health" },
  { method: "GET", path: "/version" }, { method: "GET", path: "/x", query: { action: "version" } },
  { method: "GET", path: "/search/expand", query: { q: "Panadol" } }, { method: "GET", path: "/search/expand", query: { q: "Nortryptalin!!" } },
  { method: "GET", path: "/search/expand", query: { q: "  Amoxicilline " } }, { method: "GET", path: "/search/expand", query: { q: "بانادول" } },
  { method: "GET", path: "/search/expand", query: { q: "Café" } }, { method: "GET", path: "/search/expand" },
  { method: "POST", path: "/search/expand", body: { q: "brufen" } }, { method: "POST", path: "/", body: { query: "concor" } },
  { method: "POST", path: "/anything", body: { action: "health" } }, { method: "POST", path: "/anything", body: { action: "nope" } },
  { method: "POST", path: "/search/expand", body: { q: "x".repeat(200) + "a" } }, { method: "DELETE", path: "/nope" },
];
let pass = 0; const rows = [];
for (const c of cases) {
  const a = await runOrig(c), b = await runNew(c); const keysOnly = c.path === "/version" || c.query?.action === "version";
  const same = a.status === b.status && JSON.stringify(strip(a.body, keysOnly)) === JSON.stringify(strip(b.body, keysOnly));
  if (same) pass++; rows.push({ case: `${c.method} ${c.path} ${JSON.stringify(c.query || c.body || {})}`.slice(0, 90), status: [a.status, b.status], same });
}
console.table(rows); console.log(`edge-api parity${REMOTE ? " (deployed " + REMOTE + ")" : " (local)"}: ${pass}/${cases.length}`); process.exit(pass === cases.length ? 0 : 1);
