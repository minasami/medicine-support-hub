import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const source = new URL('../../../apps/web/src/lib/pharmalink/api.ts', import.meta.url).pathname;
async function client(env = {}) {
 const output = await build({ entryPoints: [source], bundle: true, write: false, format: 'esm', platform: 'browser', define: { 'import.meta.env': JSON.stringify(env) } });
 return import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
}
test('frontend defaults off and performs no token lookup or network request', async () => {
 const module = await client(); assert.equal(module.pharmalinkAwsEnabled, false);
 let calls = 0;
 const api = module.createPharmalinkClient(async () => { calls++; return 'x'; }, { fetchImpl: async () => { calls++; } });
 await assert.rejects(api.listJobs(), /disabled/); assert.equal(calls, 0);
 assert.equal((await client({ VITE_PHARMALINK_AWS: 'false' })).pharmalinkAwsEnabled, false);
});
test('enabled frontend uses validated-token API contract and does not fall back on error', async () => {
 const module = await client({ VITE_PHARMALINK_AWS: 'true', VITE_PHARMALINK_API_URL: 'https://api.example.test' });
 let seen;
 const api = module.createPharmalinkClient(async () => 'fresh-jwt', { fetchImpl: async (url, options) => { seen = { url, ...options }; return { ok: true, json: async () => ({ data: [{ id: 'job' }] }) }; } });
 assert.deepEqual(await api.listJobs(), [{ id: 'job' }]);
 assert.equal(seen.url, 'https://api.example.test/pharmalink/jobs?limit=50');
 assert.equal(seen.headers.Authorization, 'Bearer fresh-jwt'); assert.equal(seen.credentials, 'omit');
 const denied = module.createPharmalinkClient(async () => 'jwt', { fetchImpl: async () => ({ ok: false, status: 403 }) });
 await assert.rejects(denied.listJobs(), /403/);
});
