/** In-memory Appwrite database for workspace tests. Indexed filters only; total ignores limit. */

const UNIQUE = {
  industry_company_profiles: [["company_slug"]],
  organization_members: [["organization_id", "external_user_id"]],
  company_workspace_products: [["identity_slot"]],
  company_verified_medicine_products: [["contribution_id"]],
  medicine_company_relationships: [["canonical_id", "company_slug", "relationship_role"]],
  medicines: [],
};

function conflicts(collection, rows, data, ignoreId) {
  const keys = UNIQUE[collection] || [];
  return rows.some((row) => {
    if (row.$id === ignoreId) return false;
    return keys.some((fields) => fields.every((field) => String(row[field] ?? "") === String(data[field] ?? "") && data[field] != null && data[field] !== ""));
  });
}

export function createMemoryDatabase() {
  const collections = new Map();
  let clock = 0;
  function bucket(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }
  return {
    collections,
    async listDocuments(collection, queries = []) {
      let rows = [...bucket(collection).values()];
      let limit = rows.length;
      let offset = 0;
      let order = null;
      for (const raw of queries) {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (parsed.method === "equal") {
          const values = parsed.values.map((value) => String(value));
          rows = rows.filter((row) => values.includes(String(row[parsed.attribute])));
        } else if (parsed.method === "limit") limit = Number(parsed.values[0]);
        else if (parsed.method === "offset") offset = Number(parsed.values[0]);
        else if (parsed.method === "orderAsc") order = { attribute: parsed.attribute, dir: 1 };
        else if (parsed.method === "orderDesc") order = { attribute: parsed.attribute, dir: -1 };
      }
      if (order) {
        rows.sort((left, right) => String(left[order.attribute] || "").localeCompare(String(right[order.attribute] || "")) * order.dir);
      }
      return { total: rows.length, documents: rows.slice(offset, offset + limit) };
    },
    async getDocument(collection, id) {
      return bucket(collection).get(id) || null;
    },
    async createDocument(collection, id, data, permissions = []) {
      const rows = bucket(collection);
      if (rows.has(id) || conflicts(collection, [...rows.values()], data, id)) {
        const error = new Error("Document already exists");
        error.status = 409;
        throw error;
      }
      clock += 1;
      const doc = {
        ...data,
        $id: id,
        $permissions: permissions,
        $createdAt: new Date(Date.UTC(2026, 10, 13, 0, 0, clock)).toISOString(),
      };
      rows.set(id, doc);
      return doc;
    },
    async updateDocument(collection, id, data, permissions) {
      const rows = bucket(collection);
      const current = rows.get(id);
      if (!current) {
        const error = new Error("Document not found");
        error.status = 404;
        throw error;
      }
      const next = { ...current, ...data };
      if (conflicts(collection, [...rows.values()], next, id)) {
        const error = new Error("Document already exists");
        error.status = 409;
        throw error;
      }
      if (permissions) next.$permissions = permissions;
      rows.set(id, next);
      return next;
    },
  };
}

export function createMemoryTeams() {
  const teams = new Map();
  return {
    teams,
    async getTeam(teamId) {
      return teams.get(teamId) || null;
    },
    async createTeam(teamId, name) {
      if (teams.has(teamId)) {
        const error = new Error("Team already exists");
        error.status = 409;
        throw error;
      }
      const team = { $id: teamId, name, memberships: [] };
      teams.set(teamId, team);
      return team;
    },
    async listMemberships(teamId, filter = {}) {
      const team = teams.get(teamId);
      if (!team) return [];
      return team.memberships.filter((row) => {
        if (filter.userId) return row.userId === filter.userId;
        if (filter.email) return row.userEmail === filter.email;
        return true;
      });
    },
    async createMembership(teamId, payload) {
      const team = teams.get(teamId);
      if (!team) {
        const error = new Error("Team not found");
        error.status = 404;
        throw error;
      }
      const membership = {
        $id: `ms_${team.memberships.length + 1}`,
        userId: payload.userId || "",
        userEmail: payload.email,
        roles: [...payload.roles],
      };
      team.memberships.push(membership);
      return membership;
    },
    async updateMembership(teamId, membershipId, roles) {
      const team = teams.get(teamId);
      const membership = team.memberships.find((row) => row.$id === membershipId);
      membership.roles = [...roles];
      return membership;
    },
    async deleteMembership(teamId, membershipId) {
      const team = teams.get(teamId);
      if (!team) {
        const error = new Error("Team not found");
        error.status = 404;
        throw error;
      }
      const index = team.memberships.findIndex((row) => row.$id === membershipId);
      if (index < 0) {
        const error = new Error("Membership not found");
        error.status = 404;
        throw error;
      }
      team.memberships.splice(index, 1);
    },
  };
}
