import { createAppwriteBilling } from "./company-billing-appwrite.js";
import {
  apiKeyFrom,
  createAppwriteClient,
  endpointOf,
  projectOf,
} from "./appwrite-db.js";
import { CLAIM_PROOF_BUCKET, COLLECTIONS, DATABASE_ID } from "./collections.js";
import { stampClaimAccess } from "./claim-stamp.js";
import {
  listProductsOnAppwrite,
  listReviewQueueOnAppwrite,
  reviewProductOnAppwrite,
  submitProductsOnAppwrite,
} from "./product-actions.js";
import { handleCompanyClaimRequest, notifyViaEdge } from "./provision.js";
import { handleOrganizationMembersAction, listWorkspaceForAccount, provisionWorkspace, updateCompanyProfile } from "./workspace-actions.js";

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

function claimDocument(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const nested = doc.data && typeof doc.data === "object" && !Array.isArray(doc.data) ? doc.data : null;
  if (!nested) return doc;
  return { ...nested, ...doc, $id: doc.$id || nested.$id };
}

async function fetchAccount(endpoint, project, jwt) {
  if (!jwt || jwt.length < 20 || !endpoint || !project) return null;
  async function get(path) {
    const response = await fetch(`${endpoint}${path}`, {
      headers: { "X-Appwrite-Project": project, "X-Appwrite-JWT": jwt },
    });
    if (!response.ok) throw new Error("account");
    return response.json();
  }
  try {
    const account = await get("/account");
    const memberships = await get("/account/memberships").catch(() => ({ memberships: [] }));
    account.memberships = memberships.memberships || [];
    return account;
  } catch {
    return null;
  }
}

export default async ({ req, res, log, error }) => {
  if (req.method === "OPTIONS") return res.json({ ok: true }, 204, CORS);
  const key = apiKeyFrom(req.headers, process.env);
  const endpoint = endpointOf(process.env);
  const project = projectOf(process.env);
  const client = createAppwriteClient({ endpoint, project, key });
  const body = parseBody(req);
  const jwt = String(body?.jwt || req.headers?.["x-appwrite-user-jwt"] || "");
  const claimUrl = (id) =>
    `/databases/${encodeURIComponent(DATABASE_ID)}/collections/${encodeURIComponent(COLLECTIONS.claims)}/documents/${encodeURIComponent(id)}`;

  async function updateClaim(id, data) {
    let payload = { ...data };
    let lastError = null;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        return await client.request(claimUrl(id), { method: "PATCH", data: { data: payload } });
      } catch (err) {
        lastError = err;
        const unknown = String(err?.message || "").match(/unknown attribute:?\s*"?([A-Za-z0-9_]+)/i);
        if (!unknown || !Object.prototype.hasOwnProperty.call(payload, unknown[1])) break;
        delete payload[unknown[1]];
      }
    }
    throw lastError || new Error("Could not update the claim.");
  }

  const deps = {
    env: process.env,
    log,
    fetchAccount: () => fetchAccount(endpoint, project, jwt),
    getClaim: async (id) => {
      try {
        const doc = await client.request(claimUrl(id));
        return claimDocument(doc);
      } catch (err) {
        if (err?.status === 404) return null;
        throw err;
      }
    },
    updateClaim,
    stampClaimAccess: (account, payload) => stampClaimAccess({
      getClaim: async (id) => {
        try {
          return claimDocument(await client.request(claimUrl(id)));
        } catch (err) {
          if (err?.status === 404) return null;
          throw err;
        }
      },
      getFile: (bucketId, fileId) => client.storage.getFile(bucketId, fileId),
      updateFilePermissions: (bucketId, fileId, permissions) => client.storage.updateFilePermissions(bucketId, fileId, permissions),
      updateClaimPermissions: (id, permissions) => client.request(claimUrl(id), { method: "PATCH", data: { data: {}, permissions } }),
      bucketId: CLAIM_PROOF_BUCKET,
    }, account, payload, process.env),
    provision: (fields) => provisionWorkspace(client.database, client.teams, fields, process.env),
    listWorkspace: (account) => listWorkspaceForAccount(client.database, account),
    updateProfile: (account, payload) => updateCompanyProfile(client.database, account, payload),
    handleMembers: (account, payload) => handleOrganizationMembersAction(client.database, client.teams, account, payload, process.env),
    notify: (event, claim) => notifyViaEdge(process.env, event, claim),
    listProducts: (input) => listProductsOnAppwrite(client.database, input),
    submitProducts: (input) => submitProductsOnAppwrite(client.database, input),
    listReviewQueue: () => listReviewQueueOnAppwrite(client.database),
    reviewProduct: (input) => reviewProductOnAppwrite(client.database, {
      ...input,
      reviewerId: input.reviewerId || "",
    }, log),
    ...createAppwriteBilling({
      databaseId: DATABASE_ID,
      request: (method, path, data) => {
        if (!key) {
          const error = new Error("Company billing is not configured. The function API key is missing.");
          error.status = 503;
          throw error;
        }
        return client.request(path, { method, data });
      },
    }),
  };

  const result = await handleCompanyClaimRequest(
    { method: req.method, body, headers: req.headers || {} },
    deps,
  );
  if (result.status >= 500) error?.(`company workspace failed (${result.status})`);
  else log?.(`company workspace ${result.body?.ok ? "ok" : result.status}`);
  return res.json(result.body, result.status, CORS);
};
