// AWS Lambda entry point: adapts a Function URL / API Gateway event to the request/response shape
// the MCP handler already uses, so the deployed code is byte-identical to the tested handler.
//
// Serves both the raw Function URL and the API Gateway HTTP API behind mcp.medshub.tech; both deliver
// payload format 2.0 (requestContext.http.method, headers, body), so one adapter covers both.
import mcpHandler from "./api/mcp.mjs";

export const handler = async (event = {}) => {
  const method = event.requestContext?.http?.method || event.httpMethod || "POST";
  const path = event.rawPath || event.requestContext?.http?.path || "/";
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  let body = event.body;
  if (event.isBase64Encoded && body) body = Buffer.from(body, "base64").toString("utf8");

  let parsed;
  if (body) {
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = body;
    }
  }

  // Query parameters, multi-value aware: both the Function URL and the HTTP API (payload 2.0) carry the
  // raw query string, and a caller may repeat a parameter (medicines=a&medicines=b).
  const query = {};
  for (const [key, value] of new URLSearchParams(event.rawQueryString || "")) {
    (query[key] ||= []).push(value);
  }

  const req = { method, headers, body: parsed, path, query, rawQueryString: event.rawQueryString || "" };
  const out = {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader(key, value) {
      this.headers[key] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(obj) {
      if (!this.headers["Content-Type"] && !this.headers["content-type"]) this.headers["Content-Type"] = "application/json";
      this.body = JSON.stringify(obj);
      return this;
    },
    send(text) {
      this.body = String(text);
      return this;
    },
    end() {
      if (this.body === "") this.body = "";
      return this;
    },
  };

  await mcpHandler(req, out);
  return { statusCode: out.statusCode, headers: out.headers, body: out.body || "" };
};
