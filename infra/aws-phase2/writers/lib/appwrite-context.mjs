// Runs an unchanged Appwrite (open-runtimes v5) function handler on AWS Lambda.
// Inputs: API Gateway HTTP API (payload v2.0) events, or EventBridge scheduled events (mapped to Appwrite's
// schedule trigger: POST "/", empty body). Output: an API Gateway v2 proxy result.
// The req/res objects follow the open-runtimes v5 Node context used by Appwrite Functions.

const BINARY = ["application/octet-stream", "image/", "audio/", "video/", "application/pdf"];

export function makeContext(input) {
  const headers = {};
  for (const [k, v] of Object.entries(input.headers || {})) headers[k.toLowerCase()] = String(v);
  const bodyText = input.bodyText ?? "";
  const ct = (headers["content-type"] || "text/plain").toLowerCase();
  const req = {
    headers,
    method: (input.method || "GET").toUpperCase(),
    path: input.path || "/",
    query: input.query || {},
    queryString: input.queryString || "",
    host: input.host || "",
    scheme: input.scheme || "https",
    port: input.port || 443,
    get url() { return `${this.scheme}://${this.host}${this.path}${this.queryString ? "?" + this.queryString : ""}`; },
    bodyText,
    get bodyBinary() { return Buffer.from(bodyText); },
    get bodyJson() { return JSON.parse(bodyText); },
    get body() {
      if (ct.startsWith("application/json")) return bodyText.length ? JSON.parse(bodyText) : {};
      if (BINARY.some((b) => ct.startsWith(b))) return Buffer.from(bodyText);
      return bodyText;
    },
  };
  let out = null;
  const send = (body, statusCode = 200, h = {}) => (out = { statusCode, headers: { ...h }, body: body == null ? "" : String(body) });
  const res = {
    send,
    text: send,
    binary: (bytes, statusCode = 200, h = {}) => (out = { statusCode, headers: { ...h }, body: Buffer.from(bytes).toString("base64"), isBase64Encoded: true }),
    json: (obj, statusCode = 200, h = {}) => {
      const hh = { ...h };
      if (!Object.keys(hh).some((k) => k.toLowerCase() === "content-type")) hh["content-type"] = "application/json";
      return (out = { statusCode, headers: hh, body: JSON.stringify(obj) });
    },
    empty: () => (out = { statusCode: 204, headers: {}, body: "" }),
    redirect: (url, statusCode = 301, h = {}) => (out = { statusCode, headers: { ...h, location: url }, body: "" }),
  };
  const logs = [];
  const log = (m) => { logs.push(String(m)); console.log(typeof m === "string" ? m : JSON.stringify(m)); };
  const error = (m) => { logs.push(String(m)); console.error(typeof m === "string" ? m : JSON.stringify(m)); };
  return { context: { req, res, log, error }, result: () => out, logs };
}

/** Map an AWS event to the Appwrite request shape. pathPrefix is stripped (e.g. "/fn/edge-api"). */
export function toAppwriteInput(event, pathPrefix = "") {
  if (event && event.requestContext && event.requestContext.http) {
    let path = event.rawPath || "/";
    if (pathPrefix && path.startsWith(pathPrefix)) path = path.slice(pathPrefix.length) || "/";
    const query = {};
    const qs = event.rawQueryString || "";
    for (const [k, v] of new URLSearchParams(qs)) if (!(k in query)) query[k] = v; // first value wins
    let bodyText = event.body || "";
    if (event.isBase64Encoded && bodyText) bodyText = Buffer.from(bodyText, "base64").toString("utf8");
    return { method: event.requestContext.http.method, path, query, queryString: qs, headers: event.headers || {}, host: event.requestContext.domainName, bodyText };
  }
  if (event && (event.source === "aws.events" || event["detail-type"] === "Scheduled Event")) {
    return { method: "POST", path: "/", query: {}, headers: { "x-appwrite-trigger": "schedule" }, bodyText: "" };
  }
  // Direct invoke ({ method, path, query, headers, body }) for tests and manual runs.
  const e = event || {};
  return { method: e.method || "POST", path: e.path || "/", query: e.query || {}, headers: e.headers || {}, bodyText: typeof e.body === "string" ? e.body : e.body ? JSON.stringify(e.body) : "" };
}

export function wrap(handler, { pathPrefix = "" } = {}) {
  return async (event) => {
    const { context, result } = makeContext(toAppwriteInput(event, pathPrefix));
    try {
      await handler(context);
    } catch (e) {
      console.error(String(e?.stack || e));
      return { statusCode: 500, headers: { "content-type": "text/plain" }, body: "" };
    }
    return result() || { statusCode: 500, headers: {}, body: "" };
  };
}
