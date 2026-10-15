// Appwrite REST adapter for functions that call the Appwrite Databases REST API with raw fetch
// (eda-tariff-sync, drugeye-refresh). Requests to the sentinel endpoint are turned into small ops
// ({op: list|get|update, collection, id, queries, data}) and passed to `invoke` (in AWS: lambda:Invoke of
// the in-VPC catalog gateway). Every other URL (DrugEye, tariff JSON) goes to the real network.
export const SENTINEL = "https://catalog-gateway.invalid/v1";
const RE = /^\/databases\/[^/]+\/collections\/([^/]+)\/documents(?:\/([^/?]+))?$/;

export function toOp(url, init = {}) {
  const u = new URL(url); const m = RE.exec(u.pathname.replace(/^\/v1/, ""));
  if (!m) return { error: 404 };
  const method = (init.method || "GET").toUpperCase();
  const [, collection, rawId] = m; const id = rawId && decodeURIComponent(rawId);
  if (method === "GET" && !id) {
    const queries = u.searchParams.getAll("queries[]").map((q) => {
      const o = JSON.parse(q); // older SDK shape: order*/cursor put the attribute in values[0]
      if (/^order/.test(o.method) && !o.attribute) return JSON.stringify({ method: o.method, attribute: o.values?.[0] });
      return JSON.stringify(o);
    });
    return { op: "list", collection, queries };
  }
  if (method === "GET") return { op: "get", collection, id };
  if (method === "PATCH" && id) return { op: "update", collection, id, data: JSON.parse(init.body || "{}").data || {} };
  return { error: 405 };
}

export function installRestAdapter(invoke, realFetch = globalThis.fetch) {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (!url.startsWith(SENTINEL)) return realFetch(input, init);
    const op = toOp(url, init);
    const r = op.error ? { status: op.error, body: { message: "unsupported by catalog gateway", code: op.error } } : await invoke(op);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  };
}

/** AWS transport: synchronous lambda:Invoke of the in-VPC gateway (no network path to RDS from here). */
export async function lambdaInvoker(functionName) {
  const { LambdaClient, InvokeCommand } = await import("@aws-sdk/client-lambda");
  const client = new LambdaClient({});
  return async (op) => {
    const out = await client.send(new InvokeCommand({ FunctionName: functionName, Payload: Buffer.from(JSON.stringify(op)) }));
    if (out.FunctionError) return { status: 500, body: { message: "catalog gateway error" } };
    return JSON.parse(Buffer.from(out.Payload).toString());
  };
}
