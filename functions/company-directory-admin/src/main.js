import { handleAction } from "./actions.js";
import { DirectoryError } from "./access.js";
import {
  apiKeyFrom,
  createAppwriteStore,
  createRequester,
  endpointOf,
  projectOf,
} from "./store.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-jwt,x-appwrite-user-jwt",
};

function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return null;
  }
}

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

export default async ({ req, res, log, error }) => {
  if (req.method === "OPTIONS") return res.json({ ok: true }, 204, CORS);
  const body = parseBody(req) || {};
  const endpoint = endpointOf(process.env);
  const project = projectOf(process.env);
  const key = apiKeyFrom(req.headers, process.env);
  const jwt = String(body.jwt || req.headers?.["x-appwrite-user-jwt"] || req.headers?.["x-appwrite-jwt"] || "");
  try {
    const account = await fetchAccount(endpoint, project, jwt);
    const store = createAppwriteStore(createRequester({ endpoint, project, key }));
    const result = await handleAction(store, body.action, body, account, process.env);
    return res.json(result, 200, CORS);
  } catch (err) {
    const status = Number(err?.status || 500);
    const message = err instanceof DirectoryError || status < 500 ? err.message : "Company directory request failed.";
    if (status >= 500) error?.(err?.message || message);
    else log?.(message);
    return res.json({ ok: false, error: message }, status, CORS);
  }
};
