import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, createHash } from 'node:crypto';
import { authRequiredResult } from './auth-context.mjs';

const context = new AsyncLocalStorage();
export const subjectKey = id => 'user:' + createHash('sha256').update(String(id)).digest('hex');
export const usageEnabled = () => process.env.MCP_USAGE_ENFORCE === 'true';
export class UsageError extends Error {
  constructor(reason, details = {}) {
    super(reason);
    this.code = -32029;
    this.reason = reason;
    this.details = details;
  }
}
export async function usageRpc(name, args) {
  const base = process.env.MCP_USAGE_SUPABASE_URL;
  const key = process.env.MCP_USAGE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new UsageError('usage_unavailable');
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/rest/v1/rpc/${name}`, {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!response.ok) throw new Error('ledger unavailable');
    return await response.json();
  } catch { throw new UsageError('usage_unavailable'); }
}
export function usageResult(error) {
  const obj = { error: error.reason || 'usage_unavailable', ...error.details,
    message: error.reason === 'payment_required'
      ? 'Your free MCP allowance and paid credits are exhausted. Use create_mcp_checkout to buy a request pack, or wait for the free allowance reset.'
      : 'This request was stopped before further database access. Retry only after the indicated reset or service recovery.' };
  return { isError: true, structuredContent: obj, content: [{ type: 'text', text: JSON.stringify(obj) }] };
}
export async function runMeteredTool(name, args, auth, execute) {
  if (!usageEnabled()) return execute();
  const userId = auth?.user?.userId;
  if (!userId) return authRequiredResult('Sign in to use your free MCP allowance and paid credits.');
  const requestId = randomUUID(); // Never trust a caller-supplied identity, plan, or request ID.
  try {
    const kind = name === 'get_mcp_usage' ? 'status' : name === 'create_mcp_checkout' ? 'checkout' : 'tool';
    const decision = await usageRpc('mcp_admit', { p_user: subjectKey(userId), p_tool: name, p_request: requestId, p_kind: kind });
    if (decision?.allowed !== true) throw new UsageError(decision?.reason || 'usage_unavailable', decision || {});
    return await context.run({ userId: subjectKey(userId), requestId, tool: name, calls: 0, reserved: 0 }, async () => {
      const result = await execute();
      return { ...result, _meta: { ...result?._meta, 'msh/usage': decision } };
    });
  } catch (error) {
    if (error instanceof UsageError) return usageResult(error);
    throw error;
  }
}
export async function usageStatus(auth) {
  return usageRpc('mcp_status', { p_user: subjectKey(auth.user.userId) });
}

/** Instrument every database GET within a tool, including fallback queries. */
export async function meteredAppwriteFetch(url, init = {}) {
  const ctx = context.getStore();
  if (!ctx) {
    if (usageEnabled()) throw new UsageError('unmetered_database_access');
    return fetch(url, init);
  }
  const read = !init.method || init.method === 'GET';
  if (!read) return fetch(url, { ...init, signal: init.signal || AbortSignal.timeout(15000) });
  const parsed = new URL(url);
  const list = parsed.pathname.endsWith('/documents');
  const limits = parsed.searchParams.getAll('queries[]').map(q => JSON.parse(q))
    .filter(q => q.method === 'limit').map(q => Number(q.values?.[0]));
  const bound = list ? (limits[0] ?? 25) : 1;
  if (!Number.isSafeInteger(bound) || bound < 1 || bound > 100 || limits.length > 1) throw new UsageError('invalid_read_bound');
  // Fixed hard ceilings also constrain future tools and unexpectedly long watchlists.
  if (++ctx.calls > 64 || (ctx.reserved += bound) > 1000) throw new UsageError('tool_read_budget_exceeded');
  const decision = await usageRpc('mcp_reserve_read', {
    p_user: ctx.userId, p_request: ctx.requestId, p_tool: ctx.tool, p_units: bound,
  });
  if (decision?.allowed !== true) throw new UsageError(decision?.reason || 'usage_unavailable', decision || {});
  let status = 0, returned = 0;
  try {
    const response = await fetch(url, { ...init, signal: init.signal || AbortSignal.timeout(15000) });
    status = response.status;
    if (response.ok) {
      const body = await response.clone().json();
      returned = Array.isArray(body.documents) ? body.documents.length : (body.$id ? 1 : 0);
    }
    // Do not turn a hard quota/credential/server failure into more fallback reads.
    if ([401, 403, 429].includes(status) || status >= 500) throw new UsageError('upstream_unavailable', { upstream_status: status });
    return response;
  } finally {
    // No query text, medicine IDs, tokens, names, or prescription content in telemetry.
    console.error(JSON.stringify({ event: 'mcp_database_read', source: 'mcp', feature: ctx.tool,
      request_id: ctx.requestId, reserved_read_units: bound, returned_documents: returned, status }));
  }
}
