import { createHash } from "node:crypto";
import { COLLECTIONS, DATABASE_ID } from "./access.js";

function nextId(prefix, seed) {
  return `${prefix}_${createHash("sha1").update(String(seed)).digest("hex").slice(0, 16)}`;
}

export function createMemoryStore() {
  const overrides = [];
  const mergeRequests = [];
  const pairReviews = [];
  let seq = 1;
  const uid = (prefix, seed) => `${prefix}_${seq++}_${createHash("sha1").update(String(seed)).digest("hex").slice(0, 12)}`;
  return {
    async listOverridesBySlugs(slugs) {
      const set = new Set(slugs);
      return overrides.filter((row) => set.has(row.company_slug));
    },
    async getOverrideBySlug(slug) {
      return overrides.find((row) => row.company_slug === slug) || null;
    },
    async createOverride(row) {
      const saved = { ...row, $id: uid("ovr", row.company_slug) };
      overrides.push(saved);
      return saved;
    },
    async updateOverride(id, row) {
      const index = overrides.findIndex((item) => item.$id === id);
      if (index < 0) return null;
      overrides[index] = { ...overrides[index], ...row, $id: id };
      return overrides[index];
    },
    async deleteOverride(id) {
      const index = overrides.findIndex((item) => item.$id === id);
      if (index >= 0) overrides.splice(index, 1);
    },
    async getPairReview(slot) {
      return pairReviews.find((row) => row.pair_slot === slot) || null;
    },
    async listPairReviews({ limit = 100 } = {}) {
      return pairReviews.slice(0, limit);
    },
    async createPairReview(row) {
      const saved = { ...row, $id: uid("pair", row.pair_slot) };
      pairReviews.push(saved);
      return saved;
    },
    async updatePairReview(id, row) {
      const index = pairReviews.findIndex((item) => item.$id === id);
      if (index < 0) return null;
      pairReviews[index] = { ...pairReviews[index], ...row, $id: id };
      return pairReviews[index];
    },
    async deletePairReview(id) {
      const index = pairReviews.findIndex((item) => item.$id === id);
      if (index >= 0) pairReviews.splice(index, 1);
    },
    async createMergeRequest(row) {
      const saved = { ...row, $id: uid("mr", `${row.source_slug}:${row.target_slug}:${seq}`) };
      mergeRequests.push(saved);
      return saved;
    },
    async getMergeRequest(id) {
      return mergeRequests.find((row) => row.$id === id) || null;
    },
    async updateMergeRequest(id, row) {
      const index = mergeRequests.findIndex((item) => item.$id === id);
      if (index < 0) return null;
      mergeRequests[index] = { ...mergeRequests[index], ...row, $id: id };
      return mergeRequests[index];
    },
    async findMergeRequestPair(source, target) {
      return (
        mergeRequests.find(
          (row) => row.source_slug === source && row.target_slug === target && row.status === "pending",
        ) || null
      );
    },
    async listMergeRequestsByStatus(status, limit = 100) {
      return mergeRequests.filter((row) => row.status === status).slice(0, limit);
    },
    async listMergeRequestsBySource(source, limit = 100) {
      return mergeRequests.filter((row) => row.source_slug === source).slice(0, limit);
    },
  };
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

function documentOf(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const nested = doc.data && typeof doc.data === "object" && !Array.isArray(doc.data) ? doc.data : null;
  if (!nested) return doc;
  return { ...nested, ...doc, $id: doc.$id || nested.$id };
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

  async function remove(collection, id) {
    await request(`${col(collection)}/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  return {
    async listOverridesBySlugs(slugs) {
      if (!slugs.length) return [];
      return list(COLLECTIONS.overrides, [qEqual("company_slug", slugs), qLimit(slugs.length)]);
    },
    async getOverrideBySlug(slug) {
      const rows = await list(COLLECTIONS.overrides, [qEqual("company_slug", slug), qLimit(1)]);
      return rows[0] || null;
    },
    async createOverride(row) {
      return create(COLLECTIONS.overrides, row);
    },
    async updateOverride(id, row) {
      const { $id: _ignored, ...data } = row;
      return update(COLLECTIONS.overrides, id, data);
    },
    async deleteOverride(id) {
      return remove(COLLECTIONS.overrides, id);
    },
    async getPairReview(slot) {
      const rows = await list(COLLECTIONS.pairReviews, [qEqual("pair_slot", slot), qLimit(1)]);
      return rows[0] || null;
    },
    async listPairReviews({ limit = 100 } = {}) {
      return list(COLLECTIONS.pairReviews, [qLimit(limit)]);
    },
    async createPairReview(row) {
      return create(COLLECTIONS.pairReviews, row);
    },
    async updatePairReview(id, row) {
      const { $id: _ignored, ...data } = row;
      return update(COLLECTIONS.pairReviews, id, data);
    },
    async deletePairReview(id) {
      return remove(COLLECTIONS.pairReviews, id);
    },
    async createMergeRequest(row) {
      return create(COLLECTIONS.mergeRequests, row);
    },
    async getMergeRequest(id) {
      return get(COLLECTIONS.mergeRequests, id);
    },
    async updateMergeRequest(id, row) {
      const { $id: _ignored, ...data } = row;
      return update(COLLECTIONS.mergeRequests, id, data);
    },
    async findMergeRequestPair(source, target) {
      const rows = await list(COLLECTIONS.mergeRequests, [
        qEqual("source_slug", source),
        qEqual("target_slug", target),
        qLimit(8),
      ]);
      return rows.find((row) => row.status === "pending") || null;
    },
    async listMergeRequestsByStatus(status, limit = 100) {
      return list(COLLECTIONS.mergeRequests, [qEqual("status", status), qLimit(limit)]);
    },
    async listMergeRequestsBySource(source, limit = 100) {
      return list(COLLECTIONS.mergeRequests, [qEqual("source_slug", source), qLimit(limit)]);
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
