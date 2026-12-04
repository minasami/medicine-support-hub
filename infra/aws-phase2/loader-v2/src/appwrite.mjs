// Minimal read-only Appwrite REST client (GET only). The API key comes from the environment and is never logged.
import { HttpError, parseRetryAfter, withRetry } from './retry.mjs';

const q = (o) => JSON.stringify(o);

export function createAppwriteClient({
  endpoint, projectId, databaseId, apiKey, api = 'documents', fetchImpl = globalThis.fetch, retry = {}, log = () => {},
}) {
  if (!endpoint || !projectId || !databaseId) throw new Error('Appwrite endpoint, project and database are required');
  if (!apiKey) throw new Error('APPWRITE_API_KEY is not set (server key with databases.read scope; never commit it)');
  const base = endpoint.replace(/\/+$/, '');
  const path = (c) => api === 'tablesdb'
    ? `/tablesdb/${encodeURIComponent(databaseId)}/tables/${encodeURIComponent(c)}/rows`
    : `/databases/${encodeURIComponent(databaseId)}/collections/${encodeURIComponent(c)}/documents`;
  const listKey = api === 'tablesdb' ? 'rows' : 'documents';

  const redact = (s) => String(s).replaceAll(apiKey, '[redacted]');
  async function list(collection, queries, { deadline = null } = {}) {
    const u = new URL(base + path(collection));
    for (const x of queries) u.searchParams.append('queries[]', q(x));
    return withRetry(async () => {
      let r;
      try {
        r = await fetchImpl(u, { method: 'GET', headers: { 'X-Appwrite-Project': projectId, 'X-Appwrite-Key': apiKey } });
      } catch (e) {
        throw new Error(redact(`network error on ${collection}: ${e?.message || e}`).slice(0, 300)); // retried (not an HttpError)
      }
      if (!r.ok) {
        const body = redact(await r.text().catch(() => '')).slice(0, 200); // redact BEFORE truncating
        throw new HttpError(r.status, `${collection}: HTTP ${r.status} ${body}`, { retryAfterMs: parseRetryAfter(r.headers?.get?.('retry-after')) });
      }
      const d = await r.json();
      return { total: d.total, documents: d[listKey] || [] };
    }, { ...retry, deadline, onRetry: (i) => log({ msg: 'appwrite-retry', collection, ...i }) });
  }

  return {
    // Phase 0: one document at most => at most 1 billed read per collection.
    async count(collection) {
      const d = await list(collection, [{ method: 'limit', values: [1] }]);
      return { total: Number(d.total ?? 0), returned: d.documents.length };
    },
    async page(collection, { limit, cursor, deadline = null }) {
      const qs = [{ method: 'limit', values: [limit] }, { method: 'orderAsc', attribute: '$id' }];
      if (cursor) qs.push({ method: 'cursorAfter', values: [cursor] });
      return list(collection, qs, { deadline });
    },
  };
}
