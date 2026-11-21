import { handleAction } from "./actions.js";
import {
  ConnectorError,
  assertActionAllowed,
  corsHeadersFor,
  jwtFromHeaders,
} from "./access.js";
import {
  apiKeyFrom,
  createAppwriteStore,
  createRequester,
  endpointOf,
  projectOf,
} from "./store.js";

async function fetchAccount(endpoint, project, jwt) {
  if (!jwt || jwt.length < 20 || !endpoint || !project) return null;
  try {
    const response = await fetch(`${endpoint}/account`, {
      headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt },
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return null;
  }
}

export default async ({ req, res, log, error }) => {
  const CORS = corsHeadersFor(req);
  if (req.method === "OPTIONS") return res.json({ ok: true }, 204, CORS);
  const body = parseBody(req) || {};
  const endpoint = endpointOf(process.env);
  const project = projectOf(process.env);
  const key = apiKeyFrom(req.headers, process.env);
  const jwt = jwtFromHeaders(req.headers);
  try {
    assertActionAllowed(process.env.APPWRITE_FUNCTION_ID, body.action);
    const account = await fetchAccount(endpoint, project, jwt);
    const store = createAppwriteStore(createRequester({ endpoint, project, key }));
    const result = await handleAction(store, body.action, body, account, process.env);
    return res.json(result, 200, CORS);
  } catch (err) {
    const status = Number(err?.status || 500);
    const message = err instanceof ConnectorError || status < 500 ? err.message : "Connector request failed.";
    if (status >= 500) error?.(err?.message || message);
    else log?.(message);
    return res.json({ ok: false, error: message }, status, CORS);
  }
};
