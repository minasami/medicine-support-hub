/**
 * Appwrite REST helper for company workspace writes.
 * The key is the function's x-appwrite-key header, then APPWRITE_API_KEY.
 * Callers page with indexed queries. This module does not list a collection
 * without a filter and a limit.
 */

import { DATABASE_ID } from "./collections.js";

export function endpointOf(env = process.env) {
  return String(env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/+$/, "");
}

export function projectOf(env = process.env) {
  return env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID || "";
}

export function apiKeyFrom(headers, env = process.env) {
  return String(headers?.["x-appwrite-key"] || env.APPWRITE_API_KEY || "");
}

function queryString(queries) {
  return (queries || []).map((query) => `queries[]=${encodeURIComponent(query)}`).join("&");
}

export function qEqual(attribute, value) {
  const values = Array.isArray(value) ? value : [value];
  return JSON.stringify({ method: "equal", attribute, values });
}

export function qLimit(limit) {
  return JSON.stringify({ method: "limit", values: [Number(limit) || 1] });
}

export function qOffset(offset) {
  return JSON.stringify({ method: "offset", values: [Number(offset) || 0] });
}

export function qOrderAsc(attribute) {
  return JSON.stringify({ method: "orderAsc", attribute });
}

export function qOrderDesc(attribute) {
  return JSON.stringify({ method: "orderDesc", attribute });
}

export async function writeWithStrip(write, data) {
  let payload = { ...(data || {}) };
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await write(payload);
    } catch (error) {
      lastError = error;
      const unknown = String(error?.message || "").match(/unknown attribute:?\s*"?([A-Za-z0-9_]+)/i);
      if (!unknown || !Object.prototype.hasOwnProperty.call(payload, unknown[1])) break;
      delete payload[unknown[1]];
    }
  }
  throw lastError || new Error("Appwrite write failed.");
}

export function createAppwriteClient({ endpoint, project, key, fetchImpl = globalThis.fetch }) {
  async function request(path, { method = "GET", data } = {}) {
    if (!endpoint || !project || !key) {
      const error = new Error("Appwrite is not configured for company workspace writes.");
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
      const error = new Error(payload.message || `Appwrite ${method} failed`);
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  function documentsPath(collection, suffix = "") {
    return `/databases/${encodeURIComponent(DATABASE_ID)}/collections/${encodeURIComponent(collection)}/documents${suffix}`;
  }

  const database = {
    async listDocuments(collection, queries) {
      const qs = queryString(queries);
      return request(documentsPath(collection, qs ? `?${qs}` : ""));
    },
    async getDocument(collection, id) {
      try {
        return await request(documentsPath(collection, `/${encodeURIComponent(id)}`));
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
    async createDocument(collection, id, data, permissions) {
      return writeWithStrip(
        (payload) => request(documentsPath(collection), {
          method: "POST",
          data: { documentId: id, data: payload, permissions: permissions || [] },
        }),
        data,
      );
    },
    async updateDocument(collection, id, data, permissions) {
      return writeWithStrip(
        (payload) => request(documentsPath(collection, `/${encodeURIComponent(id)}`), {
          method: "PATCH",
          data: permissions ? { data: payload, permissions } : { data: payload },
        }),
        data,
      );
    },
  };

  const teams = {
    async getTeam(teamId) {
      try {
        return await request(`/teams/${encodeURIComponent(teamId)}`);
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
    async createTeam(teamId, name) {
      try {
        return await request("/teams", {
          method: "POST",
          data: { teamId, name: String(name || teamId).slice(0, 128), roles: ["company_admin"] },
        });
      } catch (error) {
        if (error.status === 409) return { $id: teamId };
        throw error;
      }
    },
    async listMemberships(teamId, filter) {
      const email = String(filter?.email || "").trim().toLowerCase();
      if (filter && Object.prototype.hasOwnProperty.call(filter, "email") && !email && !filter.userId) {
        return [];
      }
      // userEmail is a membership response field, not a Teams query attribute.
      // Allowed filters are userId, teamId, invited, joined, confirm, and roles.
      // Query.equal("userEmail", ...) returns 400: Attribute not found in schema.
      // The Teams `search` parameter indexes the membership and user ids, not the
      // email, so it cannot find a member by address (it returns nothing). An email
      // lookup therefore pages this one team's memberships and matches userEmail exactly.
      const path = `/teams/${encodeURIComponent(teamId)}/memberships`;
      const fetchPage = async ({ limit, offset, userId }) => {
        const queries = [qLimit(limit)];
        if (offset) queries.push(qOffset(offset));
        if (userId) queries.push(qEqual("userId", userId));
        const payload = await request(`${path}?${queryString(queries)}`);
        const rows = payload.memberships || payload.documents || [];
        const rawTotal = payload.total;
        const total = rawTotal == null || rawTotal === "" ? NaN : Number(rawTotal);
        return { rows, total: Number.isFinite(total) ? total : undefined };
      };
      if (!email) {
        const { rows } = await fetchPage({ limit: 5, offset: 0, userId: filter?.userId });
        return rows;
      }
      const matches = [];
      const pageSize = 100;
      const maxRows = 1000;
      let offset = 0;
      let reachedEnd = false;
      while (offset < maxRows) {
        const { rows, total } = await fetchPage({
          limit: pageSize,
          offset,
          userId: filter?.userId,
        });
        matches.push(
          ...rows.filter((row) => String(row.userEmail || "").trim().toLowerCase() === email),
        );
        if (rows.length < pageSize || (total != null && offset + rows.length >= total)) {
          reachedEnd = true;
          break;
        }
        offset += pageSize;
      }
      if (!reachedEnd) {
        // Fail closed: a silent miss would skip a team removal or create a duplicate membership.
        const error = new Error("This organization team is too large to look up a member by email.");
        error.status = 503;
        throw error;
      }
      return matches;
    },
    async createMembership(teamId, { email, userId, roles, url }) {
      const body = {
        roles,
        url: url || "https://medicinesupport.app/company-workspace",
      };
      if (email) body.email = email;
      if (userId) body.userId = userId;
      return request(`/teams/${encodeURIComponent(teamId)}/memberships`, { method: "POST", data: body });
    },
    async updateMembership(teamId, membershipId, roles) {
      return request(`/teams/${encodeURIComponent(teamId)}/memberships/${encodeURIComponent(membershipId)}`, {
        method: "PATCH",
        data: { roles },
      });
    },
    async deleteMembership(teamId, membershipId) {
      return request(`/teams/${encodeURIComponent(teamId)}/memberships/${encodeURIComponent(membershipId)}`, {
        method: "DELETE",
      });
    },
  };

  const storage = {
    async getFile(bucketId, fileId) {
      try {
        return await request(`/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(fileId)}`);
      } catch (error) {
        if (error.status === 404) return null;
        throw error;
      }
    },
    /** Replaces file permissions only. The file name and content are untouched. */
    async updateFilePermissions(bucketId, fileId, permissions) {
      return request(`/storage/buckets/${encodeURIComponent(bucketId)}/files/${encodeURIComponent(fileId)}`, {
        method: "PUT",
        data: { permissions },
      });
    },
  };

  return { request, database, teams, storage };
}

/** Team can read. No update or delete: product_limit, status, and roles are not client-writable. */
export function teamReadPermissions(teamId) {
  return [`read("team:${teamId}")`, `read("team:${teamId}/company_admin")`];
}

export function publicReadPermissions(teamId) {
  return [`read("any")`, ...teamReadPermissions(teamId)];
}
