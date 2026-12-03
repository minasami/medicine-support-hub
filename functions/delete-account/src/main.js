import { handleDeleteRequest } from "./deletion.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-jwt",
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

function makeApi(endpoint, project, key) {
  const base = endpoint.replace(/\/$/, "");
  const call = async (path, method = "GET", data) => {
    const response = await fetch(base + path, {
      method,
      headers: { "X-Appwrite-Project": project, "X-Appwrite-Key": key, "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await response.text();
    if (!response.ok) throw Object.assign(new Error(`Appwrite ${method} failed`), { status: response.status });
    return text ? JSON.parse(text) : {};
  };
  const docs = (db, col) => `/databases/${encodeURIComponent(db)}/collections/${encodeURIComponent(col)}/documents`;
  return {
    async list(db, col, queries) {
      const qs = queries.map((q) => `queries[]=${encodeURIComponent(q)}`).join("&");
      return (await call(`${docs(db, col)}?${qs}`)).documents || [];
    },
    deleteDoc: (db, col, id) => call(`${docs(db, col)}/${encodeURIComponent(id)}`, "DELETE"),
    updateDoc: (db, col, id, data, permissions) =>
      call(`${docs(db, col)}/${encodeURIComponent(id)}`, "PATCH", { data, ...(Array.isArray(permissions) ? { permissions } : {}) }),
    getFile: (bucket, id) => call(`/storage/buckets/${encodeURIComponent(bucket)}/files/${encodeURIComponent(id)}`),
    deleteFile: (bucket, id) => call(`/storage/buckets/${encodeURIComponent(bucket)}/files/${encodeURIComponent(id)}`, "DELETE"),
    deleteUser: (id) => call(`/users/${encodeURIComponent(id)}`, "DELETE"),
  };
}

export default async ({ req, res, log, error }) => {
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const project = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const key = req.headers["x-appwrite-key"] || process.env.APPWRITE_API_KEY;
  const body = parseBody(req);
  if (req.method === "POST" && (!endpoint || !project || !key)) {
    return res.json({ error: "Account deletion is temporarily unavailable." }, 503, CORS);
  }
  const fetchAccount = async (jwt) => {
    const response = await fetch(`${endpoint.replace(/\/$/, "")}/account`, {
      headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt },
    });
    if (!response.ok) throw Object.assign(new Error("JWT rejected"), { status: response.status });
    return response.json();
  };
  const result = await handleDeleteRequest(
    { method: req.method, headers: req.headers || {}, body },
    { fetchAccount, api: endpoint && project && key ? makeApi(endpoint, project, key) : null },
  );
  // Log only outcome and counts: never JWTs, emails or document contents.
  if (result.status === 200) log(`account deleted: ${JSON.stringify(result.body.summary.deleted)}`);
  else if (result.status >= 500) error(`account deletion failed (${result.status})`);
  return res.json(result.body, result.status, CORS);
};
