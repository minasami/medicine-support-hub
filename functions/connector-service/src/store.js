import { createHash } from "node:crypto";
import { COLLECTIONS, DATABASE_ID } from "./access.js";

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
    seedTeamMembers(teamId, ids) {
      teamMembers.set(String(teamId), ids.slice());
    },
    async listActiveProviders(limit = 200) {
      return providers.filter((row) => row.active).slice(0, limit);
    },
    async listProviders(limit = 200) {
      return providers.slice(0, limit);
    },
    async getProvider(id) {
      return providers.find((row) => row.$id === id) || null;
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
    async getLot(id) {
      return lots.find((row) => row.$id === id) || null;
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
      return inquiries.find((row) => row.$id === id) || null;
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
    async listTeamMemberIds(teamId) {
      return teamMembers.get(String(teamId || "")) || [];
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
    try {
      return documentOf(await request(`${col(collection)}/${encodeURIComponent(id)}`));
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
    return documentOf(
      await request(`${col(collection)}/${encodeURIComponent(id)}`, {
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
    async listTeamMemberIds(teamId) {
      const id = String(teamId || "").trim();
      if (!id) return [];
      try {
        const payload = await request(
          `/teams/${encodeURIComponent(id)}/memberships?queries[]=${encodeURIComponent(qLimit(100))}&total=false`,
        );
        return (payload.memberships || [])
          .map((row) => String(row.userId || row.user_id || "").trim())
          .filter(Boolean);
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
  return String(headers?.["x-appwrite-key"] || env.APPWRITE_API_KEY || env.APPWRITE_FUNCTION_API_KEY || "");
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
