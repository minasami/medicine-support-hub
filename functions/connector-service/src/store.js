import { createHash } from "node:crypto";
import { COLLECTIONS, DATABASE_ID, lowerHeaders } from "./access.js";

const APPWRITE_DOCUMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,35}$/;

function documentIdOf(id) {
  const docId = String(id || "").trim();
  if (!docId || docId === "." || docId === ".." || !APPWRITE_DOCUMENT_ID.test(docId)) return "";
  return docId;
}


function qEqual(attribute, values) {
  return JSON.stringify({
    method: "equal",
    attribute,
    values: Array.isArray(values) ? values : [values],
  });
}

function qLimit(limit) {
  return JSON.stringify({ method: "limit", values: [Number(limit) || 1] });
}

function qOrderDesc(attribute) {
  return JSON.stringify({ method: "orderDesc", attribute });
}

function documentOf(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const nested = doc.data && typeof doc.data === "object" && !Array.isArray(doc.data) ? doc.data : null;
  if (!nested) return doc;
  return { ...nested, ...doc, $id: doc.$id || nested.$id };
}

export function createMemoryStore() {
  const providers = [];
  const lots = [];
  const inquiries = [];
  const teamMembers = new Map(); // teamId -> [userId]
  let seq = 1;
  const uid = (prefix, seed) =>
    `${prefix}_${seq++}_${createHash("sha1").update(String(seed)).digest("hex").slice(0, 12)}`;

  return {
    _providers: providers,
    _lots: lots,
    _inquiries: inquiries,
    seedTeamMembers(teamId, ids, { confirmed = true } = {}) {
      teamMembers.set(
        String(teamId),
        ids.map((id) => ({ userId: String(id), confirm: confirmed })),
      );
    },
    async listActiveProviders(limit = 200) {
      return providers.filter((row) => row.active).slice(0, limit);
    },
    async listProviders(limit = 200) {
      return providers.slice(0, limit);
    },
    async getProvider(id) {
      const key = documentIdOf(id);
      if (!key) return null;
      return providers.find((row) => row.$id === key) || null;
    },
    async createProvider(row) {
      const saved = { ...row, $id: uid("prv", row.display_name) };
      providers.push(saved);
      return saved;
    },
    async updateProvider(id, row) {
      const index = providers.findIndex((item) => item.$id === id);
      if (index < 0) return null;
      providers[index] = { ...providers[index], ...row, $id: id };
      return providers[index];
    },
    async listActiveLotsByMedicine(medicineId, limit = 200) {
      const key = String(medicineId || "").trim();
      return lots
        .filter((row) => row.active && String(row.medicine_id || "") === key)
        .slice(0, limit);
    },
    async listActiveLots(limit = 200) {
      return lots.filter((row) => row.active).slice(0, limit);
    },
    async listLotsByProvider(providerId, limit = 200) {
      return lots.filter((row) => row.provider_id === providerId).slice(0, limit);
    },
    async listActiveLotsByProviderMedicine(providerId, medicineId, limit = 20) {
      const provider = String(providerId || "").trim();
      const medicine = String(medicineId || "").trim();
      if (!provider || !medicine) return [];
      return lots
        .filter(
          (row) =>
            row.active &&
            row.provider_id === provider &&
            String(row.medicine_id || "") === medicine,
        )
        .slice(0, limit);
    },
    async getLot(id) {
      const key = documentIdOf(id);
      if (!key) return null;
      return lots.find((row) => row.$id === key) || null;
    },
    async createLot(row) {
      const saved = { ...row, $id: uid("lot", `${row.provider_id}:${row.sku_label}`) };
      lots.push(saved);
      return saved;
    },
    async updateLot(id, row) {
      const index = lots.findIndex((item) => item.$id === id);
      if (index < 0) return null;
      lots[index] = { ...lots[index], ...row, $id: id };
      return lots[index];
    },
    async createInquiry(row) {
      const saved = { ...row, $id: uid("inq", `${row.requester_id}:${row.provider_id}`), $createdAt: new Date().toISOString() };
      inquiries.push(saved);
      return saved;
    },
    async getInquiry(id) {
      const key = documentIdOf(id);
      if (!key) return null;
      return inquiries.find((row) => row.$id === key) || null;
    },
    async updateInquiry(id, row) {
      const index = inquiries.findIndex((item) => item.$id === id);
      if (index < 0) return null;
      inquiries[index] = { ...inquiries[index], ...row, $id: id };
      return inquiries[index];
    },
    async listInquiriesByRequester(requesterId, limit = 100) {
      return inquiries.filter((row) => row.requester_id === requesterId).slice(0, limit);
    },
    async listInquiriesByProvider(providerId, limit = 100) {
      return inquiries.filter((row) => row.provider_id === providerId).slice(0, limit);
    },
    async listTeamMemberIds(teamId, userId) {
      const rows = teamMembers.get(String(teamId || "")) || [];
      return rows
        .filter((row) => row.confirm === true && (!userId || row.userId === String(userId)))
        .map((row) => row.userId);
    },
  };
}

export function createAppwriteStore(request) {
  const col = (id) =>
    `/databases/${encodeURIComponent(DATABASE_ID)}/collections/${encodeURIComponent(id)}/documents`;

  async function list(collection, queries) {
    const qs = (queries || []).map((query) => `queries[]=${encodeURIComponent(query)}`).join("&");
    const payload = await request(`${col(collection)}?${qs}&total=false`);
    return (payload.documents || []).map(documentOf);
  }

  async function get(collection, id) {
    const docId = documentIdOf(id);
    if (!docId) return null;
    try {
      return documentOf(await request(`${col(collection)}/${encodeURIComponent(docId)}`));
    } catch (error) {
      if (error?.status === 404) return null;
      throw error;
    }
  }

  async function create(collection, data) {
    return documentOf(
      await request(col(collection), {
        method: "POST",
        data: { documentId: "unique()", data, permissions: [] },
      }),
    );
  }

  async function update(collection, id, data) {
    const docId = documentIdOf(id);
    if (!docId) return null;
    return documentOf(
      await request(`${col(collection)}/${encodeURIComponent(docId)}`, {
        method: "PATCH",
        data: { data },
      }),
    );
  }

  return {
    async listActiveProviders(limit = 200) {
      return list(COLLECTIONS.providers, [qEqual("active", true), qLimit(limit)]);
    },
    async listProviders(limit = 200) {
      return list(COLLECTIONS.providers, [qLimit(limit), qOrderDesc("$createdAt")]);
    },
    async getProvider(id) {
      return get(COLLECTIONS.providers, id);
    },
    async createProvider(row) {
      return create(COLLECTIONS.providers, row);
    },
    async updateProvider(id, row) {
      const { $id: _ignored, ...data } = row;
      return update(COLLECTIONS.providers, id, data);
    },
    async listActiveLotsByMedicine(medicineId, limit = 200) {
      const key = String(medicineId || "").trim();
      if (!key) return [];
      return list(COLLECTIONS.lots, [
        qEqual("active", true),
        qEqual("medicine_id", key),
        qLimit(limit),
      ]);
    },
    async listActiveLots(limit = 200) {
      return list(COLLECTIONS.lots, [qEqual("active", true), qLimit(limit), qOrderDesc("updated_at")]);
    },
    async listLotsByProvider(providerId, limit = 200) {
      return list(COLLECTIONS.lots, [qEqual("provider_id", providerId), qLimit(limit), qOrderDesc("updated_at")]);
    },
    async listActiveLotsByProviderMedicine(providerId, medicineId, limit = 20) {
      const provider = String(providerId || "").trim();
      const medicine = String(medicineId || "").trim();
      if (!provider || !medicine) return [];
      return list(COLLECTIONS.lots, [
        qEqual("provider_id", provider),
        qEqual("medicine_id", medicine),
        qEqual("active", true),
        qLimit(limit),
      ]);
    },
    async getLot(id) {
      return get(COLLECTIONS.lots, id);
    },
    async createLot(row) {
      return create(COLLECTIONS.lots, row);
    },
    async updateLot(id, row) {
      const { $id: _ignored, ...data } = row;
      return update(COLLECTIONS.lots, id, data);
    },
    async createInquiry(row) {
      return create(COLLECTIONS.inquiries, row);
    },
    async getInquiry(id) {
      return get(COLLECTIONS.inquiries, id);
    },
    async updateInquiry(id, row) {
      const { $id: _ignored, ...data } = row;
      return update(COLLECTIONS.inquiries, id, data);
    },
    async listInquiriesByRequester(requesterId, limit = 100) {
      return list(COLLECTIONS.inquiries, [
        qEqual("requester_id", requesterId),
        qLimit(limit),
        qOrderDesc("$createdAt"),
      ]);
    },
    async listInquiriesByProvider(providerId, limit = 100) {
      return list(COLLECTIONS.inquiries, [
        qEqual("provider_id", providerId),
        qLimit(limit),
        qOrderDesc("$createdAt"),
      ]);
    },
    async listTeamMemberIds(teamId, userId) {
      const id = String(teamId || "").trim();
      const uid = String(userId || "").trim();
      if (!id) return [];
      const queries = [qLimit(uid ? 1 : 100)];
      if (uid) queries.unshift(qEqual("userId", uid));
      try {
        const payload = await request(
          `/teams/${encodeURIComponent(id)}/memberships?${queries
            .map((query) => `queries[]=${encodeURIComponent(query)}`)
            .join("&")}&total=false`,
        );
        return (payload.memberships || [])
          .filter((row) => row.confirm === true)
          .map((row) => String(row.userId || row.user_id || "").trim())
          .filter((value) => value && (!uid || value === uid));
      } catch (error) {
        if (error?.status === 404) return [];
        throw error;
      }
    },
  };
}

export function endpointOf(env = process.env) {
  return String(env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/+$/, "");
}

export function projectOf(env = process.env) {
  return env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID || "";
}

export function apiKeyFrom(headers, env = process.env) {
  return String(lowerHeaders(headers)["x-appwrite-key"] || env.APPWRITE_API_KEY || env.APPWRITE_FUNCTION_API_KEY || "");
}

export function createRequester({ endpoint, project, key, fetchImpl = globalThis.fetch }) {
  return async function request(path, { method = "GET", data } = {}) {
    if (!endpoint || !project || !key) {
      const error = new Error("Appwrite function API key is missing.");
      error.status = 503;
      throw error;
    }
    const response = await fetchImpl(`${endpoint}${path}`, {
      method,
      headers: {
        "X-Appwrite-Project": project,
        "X-Appwrite-Key": key,
        "Content-Type": "application/json",
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text };
    }
    if (!response.ok) {
      const error = new Error(payload.message || payload.error || `Appwrite ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return payload;
  };
}
