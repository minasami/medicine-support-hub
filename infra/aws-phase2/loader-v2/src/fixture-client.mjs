// Offline stand-in for the Appwrite client: same count()/page() contract, data from memory or a fixtures dir
// (<dir>/<collection>.json = array of documents). Mirrors Appwrite's 5000 count cap and $id cursor order.
import fs from 'node:fs'; import path from 'node:path';
import { APPWRITE_COUNT_CAP } from './plan.mjs';

export function createFixtureClient(data) {
  const calls = [];
  const sorted = (c) => [...(data[c] || [])].sort((a, b) => (a.$id < b.$id ? -1 : a.$id > b.$id ? 1 : 0));
  return {
    calls,
    async count(c) { calls.push({ op: 'count', c }); const n = (data[c] || []).length; return { total: Math.min(n, APPWRITE_COUNT_CAP), returned: Math.min(n, 1) }; },
    async page(c, { limit, cursor }) {
      calls.push({ op: 'page', c, limit, cursor });
      const all = sorted(c); const start = cursor ? all.findIndex((d) => d.$id === cursor) + 1 : 0;
      if (cursor && start === 0) throw new Error(`cursor ${cursor} not found in ${c}`);
      return { total: Math.min(all.length, APPWRITE_COUNT_CAP), documents: all.slice(start, start + limit) };
    },
  };
}

export function loadFixtureDir(dir) {
  const data = {};
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) data[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return data;
}
