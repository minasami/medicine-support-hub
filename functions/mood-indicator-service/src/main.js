import { ACTIONS, HttpError, q } from "./service.js";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";

function json(res, status, body) {
  return res.json(body, status, { "content-type": "application/json" });
}
function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body);
  } catch {
    return null;
  }
}
const lower = (h) => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [String(k).toLowerCase(), v]));

export function extractJwt(headers, body) {
  const jwt = lower(headers)["x-appwrite-user-jwt"] || (body && typeof body === "object" ? body.jwt : "");
  return typeof jwt === "string" && jwt.length >= 20 && jwt.length <= 4096 ? jwt : "";
}

/** Minimal REST adapter (legacy documents API, which TablesDB still serves). */
export function restDeps(env = process.env, headers = {}) {
  const endpoint = String(env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/$/, "");
  const project = env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID || "";
  const key = env.APPWRITE_API_KEY || lower(headers)["x-appwrite-key"] || "";
  if (!endpoint || !project || !key) return null;
  const e = encodeURIComponent;
  const call = async (path, method = "GET", data) => {
    const res = await fetch(endpoint + path, {
      method,
      headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key, "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw Object.assign(new Error(`Appwrite ${method} ${res.status}`), { status: res.status, code: res.status });
    return text ? JSON.parse(text) : {};
  };
  const docs = (t) => `/databases/${e(DB)}/collections/${e(t)}/documents`;
  const qs = (queries = []) => (queries.length ? `?${queries.map((x) => `queries[]=${e(x)}`).join("&")}` : "");
  return {
    db: {
      listDocuments: (t, queries) => call(`${docs(t)}${qs(queries)}`),
      getDocument: (t, id) => call(`${docs(t)}/${e(id)}`),
      createDocument: (t, id, data, permissions) => call(docs(t), "POST", { documentId: id, data, ...(permissions ? { permissions } : {}) }),
      updateDocument: (t, id, data, permissions) => call(`${docs(t)}/${e(id)}`, "PATCH", { data, ...(permissions ? { permissions } : {}) }),
    },
    teams: {
      async isMember(teamId, userId) {
        const r = await call(`/teams/${e(teamId)}/memberships${qs([q.equal("userId", userId), q.limit(1)])}`);
        return (r.memberships || []).some((m) => m.userId === userId && m.confirm !== false);
      },
    },
    fetchAccount: async (jwt) => {
      const res = await fetch(`${endpoint}/account`, { headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt } });
      if (!res.ok) throw Object.assign(new Error("JWT rejected"), { status: res.status });
      return res.json();
    },
  };
}

export function createHandler(depsFactory) {
  return async ({ req, res, error }) => {
    if (req.method !== "POST") return json(res, 405, { success: false, error: "Method not allowed" });
    const body = parseBody(req);
    if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { success: false, error: "Invalid JSON body" });
    const deps = typeof depsFactory === "function" ? depsFactory(req) : depsFactory;
    if (!deps) return json(res, 500, { success: false, error: "Service unavailable" });
    try {
      const jwt = extractJwt(req.headers, body);
      let caller = null;
      if (jwt) {
        try {
          caller = await deps.fetchAccount(jwt);
        } catch {
          caller = null;
        }
      }
      if (!caller || typeof caller.$id !== "string") throw new HttpError(401, "Sign in to continue.");
      const fn = ACTIONS[body.action];
      if (!fn) throw new HttpError(400, "Unknown action");
      const { jwt: _drop, ...rest } = body;
      return json(res, 200, { success: true, ...(await fn(deps, caller, rest)) });
    } catch (err) {
      if (err instanceof HttpError) return json(res, err.status, { success: false, error: err.message });
      // Never log report contents or credentials.
      error?.(`mood-indicator-service: ${err.status || ""} ${err.message ? String(err.message).slice(0, 120) : "failed"}`);
      return json(res, 500, { success: false, error: "Request failed" });
    }
  };
}

export default createHandler((req) => restDeps(process.env, req.headers || {}));
