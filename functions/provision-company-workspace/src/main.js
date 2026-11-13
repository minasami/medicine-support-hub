import { createAppwriteBilling } from "./company-billing-appwrite.js";
import {
  handleCompanyClaimRequest,
  notifyViaEdge,
  rpcBody,
} from "./provision.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST,OPTIONS",
  "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-jwt,x-appwrite-user-jwt",
};

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const CLAIMS = process.env.APPWRITE_CLAIMS_COLLECTION_ID || "company_profile_claims";

function parseBody(req) {
  if (req.bodyJson && typeof req.bodyJson === "object") return req.bodyJson;
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return null;
  }
}

function endpointOf() {
  return String(process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_ENDPOINT || "").replace(/\/+$/, "");
}

function projectOf() {
  return process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID || "";
}

async function appwrite(path, { key, jwt, method = "GET", data } = {}) {
  const endpoint = endpointOf();
  const project = projectOf();
  const headers = { "X-Appwrite-Project": project, "Content-Type": "application/json" };
  if (key) headers["X-Appwrite-Key"] = key;
  if (jwt) headers["X-Appwrite-JWT"] = jwt;
  const response = await fetch(`${endpoint}${path}`, {
    method,
    headers,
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

function claimDocument(doc) {
  if (!doc || typeof doc !== "object") return doc;
  const nested = doc.data && typeof doc.data === "object" && !Array.isArray(doc.data) ? doc.data : null;
  if (!nested) return doc;
  return { ...nested, ...doc, $id: doc.$id || nested.$id };
}

async function fetchAccount(jwt) {
  if (!jwt || jwt.length < 20) return null;
  try {
    const account = await appwrite("/account", { jwt });
    const memberships = await appwrite("/account/memberships", { jwt }).catch(() => ({ memberships: [] }));
    account.memberships = memberships.memberships || [];
    return account;
  } catch {
    return null;
  }
}

function claimUrl(id) {
  return `/databases/${encodeURIComponent(DB)}/collections/${encodeURIComponent(CLAIMS)}/documents/${encodeURIComponent(id)}`;
}

async function updateClaim(id, data, key, jwt) {
  let payload = { ...data };
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await appwrite(claimUrl(id), { key, jwt: key ? undefined : jwt, method: "PATCH", data: { data: payload } });
    } catch (err) {
      lastError = err;
      const message = String(err?.message || "");
      const unknown = message.match(/unknown attribute:?\s*"?([A-Za-z0-9_]+)/i);
      if (!unknown || !Object.prototype.hasOwnProperty.call(payload, unknown[1])) break;
      delete payload[unknown[1]];
    }
  }
  throw lastError || new Error("Could not update the claim.");
}

async function provisionWithServiceRole(fields) {
  const url = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) {
    const error = new Error("Workspace provisioning is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the function.");
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${url}/rest/v1/rpc/provision_approved_company_workspace`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(rpcBody(fields)),
  });
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const missing = response.status === 404;
    const error = new Error(
      missing
        ? "Apply the company workspace migration before approving claims. The claim was not approved."
        : payload.message || payload.error || "Workspace provisioning failed. The claim was not approved.",
    );
    error.status = missing ? 503 : response.status === 401 || response.status === 403 ? 403 : 502;
    throw error;
  }
  return payload;
}

function supabaseConfig() {
  const url = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) {
    const error = new Error("Company product listing is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the function.");
    error.status = 503;
    throw error;
  }
  return { url, key };
}

function productErrorStatus(payload, response) {
  const code = String(payload.code || "");
  if (code === "23505" || code === "P0001") return 409;
  if (code === "42501") return 403;
  if (code === "P0002") return 404;
  if (code === "22023") return 400;
  if (response.status === 401 || response.status === 403) return 403;
  return response.status >= 500 ? 502 : 400;
}

async function supabaseRpc(name, args) {
  const { url, key } = supabaseConfig();
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const error = new Error(payload.message || payload.error || "Company product request failed.");
    error.status = productErrorStatus(payload, response);
    throw error;
  }
  return payload;
}

async function listWorkspace(account) {
  const url = String(process.env.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) {
    const error = new Error("Workspace provisioning is not configured.");
    error.status = 503;
    throw error;
  }
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  async function get(path) {
    const response = await fetch(`${url}${path}`, { headers });
    if (!response.ok) {
      const error = new Error("Could not read company workspace membership.");
      error.status = response.status;
      throw error;
    }
    return response.json();
  }
  const subjects = [account.$id, String(account.email || "").toLowerCase()].filter(Boolean);
  const memberships = [];
  for (const subject of subjects) {
    const rows = await get(
      `/rest/v1/organization_members?select=organization_id,role,external_user_id&is_active=eq.true&external_user_id=eq.${encodeURIComponent(subject)}`,
    );
    if (Array.isArray(rows)) memberships.push(...rows);
  }
  const orgIds = [...new Set(memberships.map((row) => row.organization_id).filter(Boolean))];
  if (!orgIds.length) return [];
  const profiles = await get(
    `/rest/v1/industry_company_profiles?select=id,organization_id,company_slug,display_name,verification_status,is_public&verification_status=eq.verified&is_public=eq.true&organization_id=in.(${orgIds.join(",")})`,
  );
  return (Array.isArray(profiles) ? profiles : []).map((profile) => {
    const membership = memberships.find((row) => row.organization_id === profile.organization_id);
    return {
      id: profile.id,
      organization_id: profile.organization_id,
      company_slug: profile.company_slug,
      display_name: profile.display_name,
      verification_status: profile.verification_status,
      is_public: profile.is_public === true,
      role: membership?.role || "company_admin",
    };
  });
}

export default async ({ req, res, log, error }) => {
  if (req.method === "OPTIONS") return res.json({ ok: true }, 204, CORS);
  const key = req.headers?.["x-appwrite-key"] || process.env.APPWRITE_API_KEY || "";
  const body = parseBody(req);
  const jwt = String(body?.jwt || req.headers?.["x-appwrite-user-jwt"] || "");
  const env = process.env;
  const result = await handleCompanyClaimRequest(
    { method: req.method, body, headers: req.headers || {} },
    {
      env,
      log,
      fetchAccount,
      getClaim: async (id) => {
        try {
          const doc = await appwrite(claimUrl(id), { key: key || undefined, jwt: key ? undefined : jwt });
          return claimDocument(doc);
        } catch (err) {
          if (err?.status === 404) return null;
          throw err;
        }
      },
      updateClaim: (id, data) => updateClaim(id, data, key, jwt),
      provision: (fields) => provisionWithServiceRole(fields),
      listWorkspace,
      notify: (event, claim) => notifyViaEdge(env, event, claim),
      listProducts: ({ profileId, actorExternal, actorEmail }) =>
        supabaseRpc("list_company_workspace_products", {
          p_profile_id: profileId,
          p_actor_external: actorExternal,
          p_actor_email: actorEmail,
        }),
      submitProducts: ({ profileId, actorExternal, actorEmail, products }) =>
        supabaseRpc("submit_company_workspace_products", {
          p_profile_id: profileId,
          p_actor_external: actorExternal,
          p_actor_email: actorEmail,
          p_products: products,
        }),
      listReviewQueue: () => supabaseRpc("list_pending_company_workspace_products", {}),
      reviewProduct: ({ productId, decision, reviewerNotes, reviewerEmail }) =>
        supabaseRpc("review_company_workspace_product", {
          p_product_id: productId,
          p_decision: decision,
          p_reviewer_notes: reviewerNotes || "",
          p_reviewer_email: reviewerEmail || "",
        }),
      ...createAppwriteBilling({
        databaseId: DB,
        request: (method, path, data) => {
          if (!key) {
            const error = new Error("Company billing is not configured. The function API key is missing.");
            error.status = 503;
            throw error;
          }
          return appwrite(path, { key, method, data });
        },
      }),
    },
  );
  if (result.status >= 500) error?.(`company workspace failed (${result.status})`);
  else log?.(`company workspace ${result.body?.ok ? "ok" : result.status}`);
  return res.json(result.body, result.status, CORS);
};
