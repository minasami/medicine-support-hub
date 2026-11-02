/**
 * In-memory Appwrite used by rx-data-isolation tests. It models the parts of
 * Appwrite's authorization that matter here (documented Appwrite behaviour):
 *  - a user's roles: any, users, user:<id>, team:<id> for confirmed memberships;
 *  - with documentSecurity=true an action is allowed if the COLLECTION or the
 *    DOCUMENT grants it to one of the caller's roles;
 *  - unreadable documents look like 404 and are filtered out of lists;
 *  - client creates need collection create(); without explicit permissions the
 *    creator gets read/update/delete on the new document; a client may only grant
 *    permissions to roles it holds;
 *  - a server (API key) bypasses all permission checks.
 * It is a model, not Appwrite itself: tests built on it are mocked tests.
 */
let seq = 0;
const err = (status, message) => Object.assign(new Error(message), { status, code: status });

export function fakeAppwrite({ collections = {}, teams = {}, files = {} } = {}) {
  const cols = new Map();
  for (const [name, c] of Object.entries(collections)) {
    cols.set(name, {
      permissions: [...(c.permissions || [])],
      documentSecurity: c.documentSecurity !== false,
      docs: new Map((c.documents || []).map((d) => [d.$id, structuredClone({ $permissions: [], ...d })])),
    });
  }
  const teamMap = new Map(Object.entries(teams).map(([k, v]) => [k, new Set(v)]));
  const fileMap = new Map(Object.entries(files));
  const log = [];

  const col = (name) => {
    const c = cols.get(name);
    if (!c) throw err(404, `Collection ${name} not found`);
    return c;
  };
  const rolesOf = (uid) => {
    const r = ["any", "users", `user:${uid}`];
    for (const [t, members] of teamMap) if (members.has(uid)) r.push(`team:${t}`);
    return r;
  };
  const grants = (perms, action, roles) => perms.some((p) => roles.some((r) => p === `${action}("${r}")`));
  const can = (c, doc, action, roles) => grants(c.permissions, action, roles) || (c.documentSecurity && doc && grants(doc.$permissions || [], action, roles));

  function matches(doc, queries = []) {
    for (const raw of queries) {
      const q = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (q.method === "equal" && !q.values.includes(doc[q.attribute])) return false;
      if (q.method === "contains" && !(Array.isArray(doc[q.attribute]) ? q.values.some((v) => doc[q.attribute].includes(v)) : q.values.some((v) => String(doc[q.attribute] ?? "").includes(v)))) return false;
      if (q.method === "greaterThan" && !(doc[q.attribute] > q.values[0])) return false;
    }
    return true;
  }
  function list(c, queries, filter) {
    const parsed = (queries || []).map((q) => (typeof q === "string" ? JSON.parse(q) : q));
    let docs = [...c.docs.values()].filter((d) => matches(d, queries)).filter(filter);
    const order = parsed.find((q) => q.method === "orderDesc" || q.method === "orderAsc");
    if (order) {
      const dir = order.method === "orderDesc" ? -1 : 1;
      docs.sort((a, b) => (a[order.attribute] > b[order.attribute] ? dir : a[order.attribute] < b[order.attribute] ? -dir : 0));
    }
    const limit = parsed.find((q) => q.method === "limit")?.values[0] ?? 25;
    docs = docs.slice(0, limit);
    return { total: docs.length, documents: docs.map((d) => structuredClone(d)) };
  }
  const newId = (id) => (!id || id === "unique()" ? `doc${String(++seq).padStart(6, "0")}` : id);

  const server = {
    async listDocuments(_db, name, queries) {
      return list(col(name), queries, () => true);
    },
    async getDocument(_db, name, id) {
      const d = col(name).docs.get(id);
      if (!d) throw err(404, "Document not found");
      return structuredClone(d);
    },
    async createDocument(_db, name, id, data, permissions) {
      const c = col(name);
      const docId = newId(id);
      if (c.docs.has(docId)) throw err(409, "exists");
      const doc = { ...structuredClone(data), $id: docId, $permissions: [...(permissions || [])] };
      c.docs.set(docId, doc);
      log.push(["server.create", name, docId]);
      return structuredClone(doc);
    },
    async updateDocument(_db, name, id, data, permissions) {
      const d = col(name).docs.get(id);
      if (!d) throw err(404, "Document not found");
      Object.assign(d, structuredClone(data || {}));
      if (permissions) d.$permissions = [...permissions];
      return structuredClone(d);
    },
    async deleteDocument(_db, name, id) {
      if (!col(name).docs.delete(id)) throw err(404, "Document not found");
    },
  };

  function asUser(uid) {
    const roles = () => rolesOf(uid);
    const visible = (c, d) => can(c, d, "read", roles());
    return {
      uid,
      async listDocuments(_db, name, queries) {
        const c = col(name);
        return list(c, queries, (d) => visible(c, d));
      },
      async getDocument(_db, name, id) {
        const c = col(name);
        const d = c.docs.get(id);
        if (!d || !visible(c, d)) throw err(404, "Document not found");
        return structuredClone(d);
      },
      async createDocument(_db, name, id, data, permissions) {
        const c = col(name);
        if (!grants(c.permissions, "create", roles())) throw err(401, "Not authorized to create");
        let perms = permissions;
        if (!perms) perms = [`read("user:${uid}")`, `update("user:${uid}")`, `delete("user:${uid}")`];
        for (const p of perms) {
          const r = p.match(/"([^"]+)"/)?.[1];
          if (!roles().includes(r)) throw err(401, `Permissions must be one of: ${roles().join(",")}`);
        }
        const docId = newId(id);
        const doc = { ...structuredClone(data), $id: docId, $permissions: [...perms] };
        c.docs.set(docId, doc);
        return structuredClone(doc);
      },
      async updateDocument(_db, name, id, data, permissions) {
        const c = col(name);
        const d = c.docs.get(id);
        if (!d || !visible(c, d)) {
          if (d && can(c, d, "update", roles())) {
            /* update without read is allowed in Appwrite */
          } else throw err(404, "Document not found");
        }
        if (!can(c, d, "update", roles())) throw err(401, "Not authorized to update");
        if (permissions) d.$permissions = [...permissions];
        Object.assign(d, structuredClone(data || {}));
        return structuredClone(d);
      },
      async deleteDocument(_db, name, id) {
        const c = col(name);
        const d = c.docs.get(id);
        if (!d) throw err(404, "Document not found");
        if (!can(c, d, "delete", roles())) throw err(visible(c, d) ? 401 : 404, "Not authorized to delete");
        c.docs.delete(id);
      },
    };
  }

  const teamsApi = {
    async isMember(teamId, userId) {
      return Boolean(teamId && userId && teamMap.get(teamId)?.has(userId));
    },
  };
  const storage = {
    async getFile(_bucket, id) {
      const f = fileMap.get(id);
      if (!f) throw err(404, "File not found");
      return structuredClone(f);
    },
    async deleteFile(_bucket, id) {
      fileMap.delete(id);
    },
  };
  const jwtFor = (uid) => `jwt.${uid}.xxxxxxxxxxxxxxxxxxxxxxxx`;
  const fetchAccount = async (jwt) => {
    const m = /^jwt\.([^.]+)\.x+$/.exec(String(jwt));
    if (!m) throw err(401, "Invalid JWT");
    return { $id: m[1] };
  };
  const pushes = [];
  const messaging = {
    async createPush(id, title, body, users, data) {
      pushes.push({ title, users, data });
      return { $id: `push${pushes.length}` };
    },
  };

  return {
    server,
    asUser,
    teams: teamsApi,
    storage,
    messaging,
    fetchAccount,
    jwtFor,
    pushes,
    files: fileMap,
    setCollectionPermissions(name, permissions, documentSecurity = true) {
      const c = col(name);
      c.permissions = [...permissions];
      c.documentSecurity = documentSecurity;
    },
    collectionPermissions: (name) => [...col(name).permissions],
    raw: (name) => col(name).docs,
    log,
  };
}

/** Invoke an Appwrite-style handler; returns { status, body }. */
export async function invoke(handler, { headers = {}, body = {}, method = "POST" } = {}) {
  let out;
  const res = { json: (b, status = 200) => (out = { status, body: b }) };
  const noop = () => {};
  await handler({ req: { method, headers, body: JSON.stringify(body), bodyJson: body }, res, log: noop, error: noop });
  return out;
}
