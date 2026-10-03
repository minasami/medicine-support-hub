import { handleCareerRequest, ServiceError } from "./service.js";
const DB = "medicine_support_hub",
  COLLECTION = "professional_records";
const q = (method, attribute, values) =>
  JSON.stringify({
    method,
    ...(attribute ? { attribute } : {}),
    ...(values ? { values } : {}),
  });
export function createRepository(api, transactionId) {
  const root = `/databases/${DB}/collections/`;
  const tx = transactionId ? { transactionId } : {};
  const decode = (d) => ({
    id: d.$id,
    kind: d.kind,
    owner: d.owner,
    org: d.org,
    parent: d.parent,
    status: d.status,
    data: JSON.parse(d.payload),
    createdAt: d.$createdAt,
    updatedAt: d.$updatedAt,
  });
  const encode = (r) => ({
    kind: r.kind,
    owner: r.owner,
    org: r.org,
    parent: r.parent,
    status: r.status,
    payload: JSON.stringify(r.data),
  });
  async function list(collection, filters = {}) {
    const rows = [];
    let cursor;
    for (let page = 0; page < 20; page++) {
      const params = new URLSearchParams(tx);
      const queries = [
        q("limit", null, [100]),
        ...Object.entries(filters).map(([k, v]) => q("equal", k, [v])),
      ];
      if (cursor) queries.push(q("cursorAfter", null, [cursor]));
      for (const query of queries) params.append("queries[]", query);
      const result = await api(`${root}${collection}/documents?${params}`);
      rows.push(...result.documents);
      if (result.documents.length < 100) return rows;
      cursor = result.documents.at(-1).$id;
    }
    throw new ServiceError(503, "Too many records; please contact support");
  }
  return {
    async get(id) {
      try {
        return decode(
          await api(
            `${root}${COLLECTION}/documents/${encodeURIComponent(id)}${transactionId ? "?transactionId=" + encodeURIComponent(transactionId) : ""}`,
          ),
        );
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },
    async list(kind, filters) {
      return (await list(COLLECTION, { kind, ...filters })).map(decode);
    },
    async create(r) {
      return decode(
        await api(`${root}${COLLECTION}/documents`, "POST", {
          documentId: r.id,
          data: encode(r),
          permissions: [],
          ...tx,
        }),
      );
    },
    async save(r) {
      return decode(
        await api(
          `${root}${COLLECTION}/documents/${encodeURIComponent(r.id)}`,
          "PATCH",
          { data: encode(r), ...tx },
        ),
      );
    },
    async companies() {
      return (
        await list("company_profiles", {
          verification_status: "verified",
          is_public: true,
        })
      ).map((d) => ({
        id: d.$id,
        company_slug: d.company_slug,
        display_name: d.display_name,
        verification_status: d.verification_status,
        is_public: d.is_public,
      }));
    },
    async grants(user) {
      return list("platform_permissions", { user_id: user });
    },
  };
}
export default async ({ req, res, error }) => {
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT?.replace(
      /\/$/,
      "",
    ),
    project = process.env.APPWRITE_FUNCTION_PROJECT_ID,
    key = req.headers["x-appwrite-key"];
  if (!endpoint || !project || !key)
    return res.json({ error: "Careers service is unavailable" }, 503);
  let transactionId;
  const api = async (path, method = "GET", body) => {
    const response = await fetch(endpoint + path, {
      method,
      headers: {
        "X-Appwrite-Project": project,
        "X-Appwrite-Key": key,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok)
      throw new ServiceError(
        response.status,
        "Careers database operation failed",
      );
    return data;
  };
  try {
    if (req.method !== "POST") throw new ServiceError(405, "Use POST");
    const request = req.bodyJson ?? JSON.parse(req.body || "{}");
    if (
      !request ||
      typeof request.path !== "string" ||
      request.path.length > 1000 ||
      !request.path.startsWith("/rest/v1/")
    )
      throw new ServiceError(400, "Invalid request");
    let actor = null;
    const authorization = req.headers.authorization || "";
    const jwt = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : req.headers["x-appwrite-user-jwt"];
    if (jwt) {
      const response = await fetch(endpoint + "/account", {
        headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt },
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new ServiceError(401, "Please sign in again");
      const account = await response.json();
      actor = account.$id;
      if (!actor || account.status === false)
        throw new ServiceError(401, "Please sign in again");
    }
    if (!actor) throw new ServiceError(401, "Please sign in");
    if (request.method && request.method !== "GET")
      transactionId = (
        await api("/databases/transactions", "POST", { ttl: 60 })
      ).$id;
    const result = await handleCareerRequest(
      createRepository(api, transactionId),
      actor,
      request,
    );
    if (transactionId)
      await api(`/databases/transactions/${transactionId}`, "PATCH", {
        commit: true,
      });
    return res.json({ data: result });
  } catch (e) {
    if (transactionId)
      try {
        await api(`/databases/transactions/${transactionId}`, "PATCH", {
          rollback: true,
        });
      } catch {}
    const status = e instanceof ServiceError && e.status < 500 ? e.status : 503;
    if (status === 503) error("Careers service request failed");
    return res.json(
      {
        error:
          status === 503
            ? "Careers service is unavailable. Please retry later."
            : status === 409
              ? "This record changed or already exists. Refresh before retrying."
              : e.message,
      },
      status,
    );
  }
};
