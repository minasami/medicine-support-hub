import { handleAction } from "./actions.js";
import { B2BError, corsHeadersFor, jwtFromHeaders } from "./access.js";
import { apiKeyFrom, createAppwriteStore, createRequester, endpointOf, projectOf } from "./store.js";

async function fetchAccount(endpoint, project, jwt) {
  if (!jwt || !endpoint || !project) return null;
  try {
    const response = await fetch(`${endpoint}/account`, { headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt } });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

function parseBody(req) {
  try {
    // req.bodyJson is a getter that throws on malformed JSON in the node-22 runtime.
    if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  } catch {
    return null;
  }
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return null;
  }
}

export default async ({ req, res, log, error }) => {
  const CORS = corsHeadersFor(req);
  if (req.method === "OPTIONS") return res.send("", 204, CORS);
  const body = parseBody(req);
  if (!body) return res.json({ ok: false, error: "Invalid request body." }, 400, CORS);
  const endpoint = endpointOf(process.env);
  const project = projectOf(process.env);
  const key = apiKeyFrom(req.headers, process.env);
  try {
    const account = await fetchAccount(endpoint, project, jwtFromHeaders(req.headers));
    const store = createAppwriteStore(createRequester({ endpoint, project, key }));
    const result = await handleAction(store, body.action, body, account, process.env);
    return res.json(result, 200, CORS);
  } catch (err) {
    const status = Number(err?.status || 500);
    // Only our own validation messages reach the client; raw Appwrite/provider errors stay in logs.
    const message = err instanceof B2BError ? err.message : "B2B request failed.";
    // Log the action and status only; never log buyer phone or licence data.
    if (status >= 500) error?.(`b2b-service ${String(body.action || "").slice(0, 40)} failed: ${err?.message || message}`);
    else log?.(`b2b-service ${String(body.action || "").slice(0, 40)} -> ${status}`);
    return res.json({ ok: false, error: message }, status, CORS);
  }
};
