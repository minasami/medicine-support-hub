import { randomUUID } from "node:crypto";
import { createCrmService } from "./crm.js";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const COL = {
  availability: "medicine_distribution_availability",
  representative: "company_area_representatives",
  message: "company_representative_messages",
  reply: "partner_enquiry_replies",
};
const query = (method, attribute, values) => JSON.stringify({ method, ...(attribute ? { attribute } : {}), ...(values ? { values } : {}) });
const equal = (key, value) => query("equal", key, [value]);
const limit = (n) => query("limit", null, [n]);
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function text(value, max, required = false) {
  const result = typeof value === "string" ? value.trim() : "";
  if ((required && !result) || result.length > max) throw new HttpError(400, "A required field is missing or too long.");
  return result;
}
function id(value) {
  const result = text(value, 36, true);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(result)) throw new HttpError(400, "Invalid record identifier.");
  return result;
}
function oneOf(value, options) {
  if (!options.includes(value)) throw new HttpError(400, "Invalid submission value.");
  return value;
}
function publicFields(kind, row) {
  const keys = kind === "availability"
    ? ["company_profile_id", "medicine_name", "channel_type", "channel_name", "country", "governorate", "city", "area", "availability_status", "source_url", "observed_at", "representative_name"]
    : ["company_profile_id", "organization_id", "full_name", "role_title", "country", "governorate", "city", "area"];
  return Object.fromEntries([["id", row.$id], ...keys.map(key => [key, row[key] || null])]);
}

export function createHandler(deps, reviewerTeam = "partner_reviewers", crmEnabled = false) {
  const crm = createCrmService(deps);
  async function mutateRecord(col, recordId, work) {
    const tx = (await deps.begin()).$id;
    try {
      // Stage a real change before reading: conflict detection must cover the
      // validation read, not just the later decision/reply write.
      await deps.update(col, recordId, { mutation_token: randomUUID() }, undefined, tx);
      const row = await deps.get(col, recordId, tx);
      const result = await work(row, tx);
      await deps.commit(tx);
      return result;
    } catch (e) {
      await deps.rollback(tx).catch(() => {});
      if (e.status === 409) throw new HttpError(409, "This record changed or no longer accepts this action. Refresh before trying again.");
      if (!e.status || e.status >= 500) throw new HttpError(503, "The save could not be confirmed. Refresh the record before trying again.");
      throw e;
    }
  }
  async function caller(req, body) {
    const jwt = req.headers?.["x-appwrite-user-jwt"] || body.jwt;
    if (typeof jwt !== "string" || jwt.length < 20 || jwt.length > 4096) throw new HttpError(401, "Sign in again to continue.");
    try {
      const account = await deps.account(jwt);
      if (!account?.$id) throw new Error("Missing caller");
      return account.$id;
    } catch { throw new HttpError(401, "Sign in again to continue."); }
  }
  async function company(companyId) {
    const row = await deps.get("partner_companies", id(companyId));
    if (row.status !== "verified" || !row.team_id) throw new HttpError(403, "This company is not verified for partner services.");
    id(row.team_id);
    return row;
  }
  async function member(companyId, user) {
    const row = await company(companyId);
    if (!await deps.member(row.team_id, user)) throw new HttpError(403, "Verified company team access is required.");
    return row;
  }
  const read = (role) => `read("${role}")`;
  const privatePermissions = (user, team) => [read(`user:${user}`), read(`team:${team}`), read(`team:${reviewerTeam}`)];
  return async ({ req, res, error = () => {} }) => {
    try {
      let body;
      try { body = req.bodyJson || JSON.parse(req.body || "{}"); } catch { throw new HttpError(400, "Invalid JSON."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid request.");
      if (req.method !== "POST") throw new HttpError(405, "Use POST.");
      const action = body.action;
      if (action === "list_public") {
        const owner = await company(body.company_profile_id);
        const filters = [equal("company_profile_id", owner.$id), equal("status", "approved"), limit(50)];
        const [availability, representatives] = await Promise.all([
          deps.list(COL.availability, [...filters, query("orderDesc", "$createdAt")]),
          deps.list(COL.representative, [...filters, equal("is_public", true)]),
        ]);
        return res.json({ success: true, availability: availability.documents.map(row => publicFields("availability", row)), representatives: representatives.documents.map(row => publicFields("representative", row)) }, 200);
      }
      const user = await caller(req, body);
      if (typeof action === "string" && action.startsWith("crm_")) {
        if (!crmEnabled) throw new HttpError(503, "Company CRM is not available yet.");
        return res.json({ success: true, ...await crm(body, user) }, ["crm_list","crm_capabilities","crm_assignable_members"].includes(action) ? 200 : 201);
      }
      if (action === "list_review_queue") {
        if (!await deps.member(reviewerTeam, user)) throw new HttpError(403, "Partner reviewer access is required.");
        const kind = oneOf(body.kind, ["availability", "representative"]);
        const filters = [equal("status", "pending"), query("orderAsc", "$id"), limit(26)];
        if (body.after) filters.push(query("cursorAfter", null, [id(body.after)]));
        const result = await deps.list(COL[kind], filters);
        const page = result.documents.slice(0, 25);
        const companyIds = [...new Set(page.map(row => row.company_profile_id))];
        const companies = companyIds.length ? await deps.list("partner_companies", [query("equal", "$id", companyIds), limit(25)]) : { documents: [] };
        const companyNames = new Map(companies.documents.map(row => [row.$id, row.display_name]));
        return res.json({ success: true, records: page.map(row => ({
          ...publicFields(kind, row),
          company_name: companyNames.get(row.company_profile_id) || row.company_profile_id,
          email: row.email || row.representative_email || "",
          phone: row.phone || row.representative_phone || "",
          whatsapp_phone: row.whatsapp_phone || "",
          created_at: row.$createdAt,
          can_review: row.submitted_by !== user,
        })), next_cursor: result.documents.length > 25 ? page[page.length - 1].$id : null }, 200);
      }
      if (["get_thread", "reply", "set_enquiry_status"].includes(action)) {
        const message = await deps.get(COL.message, id(body.message_id));
        const owner = await company(message.company_profile_id);
        const sender = message.sender_user_id === user;
        const teamMember = await deps.member(owner.team_id, user);
        if (!sender && !teamMember) throw new HttpError(403, "You are not part of this enquiry.");
        if (action === "get_thread") {
          const replies = await deps.list(COL.reply, [equal("message_id", message.$id), query("orderDesc", "$createdAt"), limit(50)]);
          return res.json({ success: true, enquiry: { id: message.$id, subject: message.subject, body: message.body, status: message.status, created_at: message.$createdAt, status_updated_at: message.status_updated_at || null }, can_manage_status: teamMember,
            replies: [...replies.documents].reverse().map(row => ({ id: row.$id, body: row.body, sender_role: row.sender_role, created_at: row.$createdAt })) }, 200);
        }
        if (action === "set_enquiry_status") {
          if (!teamMember) throw new HttpError(403, "Only the company team can change enquiry status.");
          const status = oneOf(body.status, ["open", "in_progress", "resolved"]);
          const row = await mutateRecord(COL.message, message.$id, async (fresh, tx) => {
            await member(fresh.company_profile_id, user);
            return deps.update(COL.message, fresh.$id, { status, status_updated_by: user, status_updated_at: new Date().toISOString() }, undefined, tx);
          });
          return res.json({ success: true, id: row.$id, status }, 200);
        }
        const replyBody = text(body.body, 4000, true);
        const row = await mutateRecord(COL.message, message.$id, async (fresh, tx) => {
          const freshOwner = await company(fresh.company_profile_id);
          const freshMember = await deps.member(freshOwner.team_id, user);
          if (fresh.sender_user_id !== user && !freshMember) throw new HttpError(403, "You are not part of this enquiry.");
          if (fresh.status === "resolved") throw new HttpError(409, "The company team must reopen this enquiry before another reply.");
          return deps.create(COL.reply, randomUUID(), {
            message_id: fresh.$id, company_profile_id: freshOwner.$id, sender_user_id: user,
            sender_role: freshMember ? "company" : "sender", body: replyBody,
          }, [read(`user:${fresh.sender_user_id}`), read(`team:${freshOwner.team_id}`)], tx);
        });
        return res.json({ success: true, id: row.$id }, 201);
      }
      if (action === "list_my_companies") {
        const teams = await deps.userTeams(req.headers?.["x-appwrite-user-jwt"] || body.jwt);
        const teamIds = teams.teams.map(team => team.$id).slice(0, 50);
        if (!teamIds.length) return res.json({ success: true, companies: [] }, 200);
        const rows = await deps.list("partner_companies", [query("equal", "team_id", teamIds), equal("status", "verified"), limit(50)]);
        const companies = [];
        for (const row of rows.documents) {
          if (await deps.member(row.team_id, user)) companies.push({ id: row.$id, organization_id: row.$id, display_name: row.display_name, company_slug: row.company_slug });
        }
        return res.json({ success: true, companies }, 200);
      }
      if (action === "list_pending" || action === "list_inbox") {
        const owner = await member(body.company_profile_id, user);
        const filters = [equal("company_profile_id", owner.$id), limit(25), query("orderDesc", "$createdAt")];
        if (action === "list_inbox") {
          const rows = await deps.list(COL.message, filters);
          return res.json({ success: true, messages: rows.documents.map(row => ({ id: row.$id, representative_id: row.representative_id, subject: row.subject, body: row.body, status: row.status, created_at: row.$createdAt })) }, 200);
        }
        filters.push(equal("status", "pending"));
        const [availability, representatives] = await Promise.all([deps.list(COL.availability, filters), deps.list(COL.representative, filters)]);
        return res.json({ success: true, availability: availability.documents.map(row => ({ ...publicFields("availability", row), status: row.status })), representatives: representatives.documents.map(row => ({ ...publicFields("representative", row), status: row.status })) }, 200);
      }
      if (action === "submit_availability" || action === "submit_representative") {
        const owner = await member(body.company_profile_id, user);
        const data = { company_profile_id: owner.$id, organization_id: owner.$id, submitted_by: user, status: "pending", is_public: false };
        for (const key of ["country", "governorate", "city", "area"]) data[key] = text(body[key], 128);
        let kind;
        if (action === "submit_availability") {
          kind = "availability";
          Object.assign(data, {
            medicine_name: text(body.medicine_name, 256, true),
            channel_type: oneOf(body.channel_type, ["pharmacy", "pharmaceutical_warehouse", "pharmaceutical_distributor"]),
            channel_name: text(body.channel_name, 256, true),
            availability_status: oneOf(body.availability_status, ["available", "limited", "out_of_stock", "preorder"]),
            representative_name: text(body.representative_name, 256),
            representative_email: text(body.representative_email, 256),
            representative_phone: text(body.representative_phone, 64),
            source_url: text(body.source_url, 512),
            observed_at: new Date().toISOString(),
          });
          if (data.source_url) {
            try { if (!["https:", "http:"].includes(new URL(data.source_url).protocol)) throw new Error(); }
            catch { throw new HttpError(400, "Use an HTTP or HTTPS source URL."); }
          }
        } else {
          kind = "representative";
          Object.assign(data, { full_name: text(body.full_name, 256, true), role_title: text(body.role_title, 128), email: text(body.email, 256), phone: text(body.phone, 64, true), whatsapp_phone: text(body.whatsapp_phone, 64) });
        }
        const row = await deps.create(COL[kind], randomUUID(), data, privatePermissions(user, owner.team_id));
        return res.json({ success: true, id: row.$id, status: "pending" }, 201);
      }
      if (action === "review") {
        if (!await deps.member(reviewerTeam, user)) throw new HttpError(403, "Partner reviewer access is required.");
        const kind = oneOf(body.kind, ["availability", "representative"]);
        const recordId = id(body.record_id);
        const status = oneOf(body.status, ["approved", "rejected"]);
        const updated = await mutateRecord(COL[kind], recordId, async (row, tx) => {
          const owner = await company(row.company_profile_id);
          if (row.submitted_by === user) throw new HttpError(403, "A different reviewer must review this submission.");
          if (row.status !== "pending") throw new HttpError(409, "This submission has already been reviewed.");
          // The service alone publishes redacted fields; full records remain private.
          return deps.update(COL[kind], recordId, { status, is_public: status === "approved", reviewed_by: user, reviewed_at: new Date().toISOString() }, privatePermissions(row.submitted_by, owner.team_id), tx);
        });
        return res.json({ success: true, id: updated.$id, status }, 200);
      }
      if (action === "send_message") {
        const rep = await deps.get(COL.representative, id(body.representative_id));
        if (rep.status !== "approved" || rep.is_public !== true) throw new HttpError(409, "This representative is not accepting enquiries.");
        const owner = await company(rep.company_profile_id);
        const row = await deps.create(COL.message, randomUUID(), {
          representative_id: rep.$id, company_profile_id: owner.$id, organization_id: owner.$id,
          sender_user_id: user, subject: text(body.subject, 256, true), body: text(body.body, 4000, true),
          status: "open",
        }, [read(`user:${user}`), read(`team:${owner.team_id}`)]);
        return res.json({ success: true, id: row.$id }, 201);
      }
      throw new HttpError(400, "Unknown partner action.");
    } catch (e) {
      const status = e.status || e.code || 500;
      if (status >= 500) error("Partner service failed.");
      return res.json({ success: false, error: status >= 500 ? "The request could not be confirmed. Refresh before trying again." : e.message }, status);
    }
  };
}

export function restDependencies(env, headers) {
  const endpoint = String(env.APPWRITE_FUNCTION_API_ENDPOINT || env.APPWRITE_ENDPOINT || "").replace(/\/$/, "");
  const project = env.APPWRITE_FUNCTION_PROJECT_ID || env.APPWRITE_PROJECT_ID;
  const key = headers["x-appwrite-key"] || env.APPWRITE_API_KEY;
  if (!endpoint || !project || !key) throw new HttpError(503, "Partner service is not configured.");
  async function call(path, method = "GET", data, jwt) {
    const response = await fetch(endpoint + path, {
      method, headers: { "X-Appwrite-Project": project, ...(jwt ? { "X-Appwrite-JWT": jwt } : { "X-Appwrite-Key": key }), "Content-Type": "application/json" },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new HttpError(response.status, result.message || "Partner request failed.");
    return result;
  }
  const e = encodeURIComponent;
  const docs = (col) => `/databases/${e(DB)}/collections/${e(col)}/documents`;
  const qs = (queries) => "?" + queries.map(q => `queries[]=${e(q)}`).join("&");
  return {
    account: jwt => call("/account", "GET", undefined, jwt),
    userTeams: jwt => call("/teams" + qs([limit(50)]), "GET", undefined, jwt),
    begin: () => call("/databases/transactions", "POST", { ttl: 60 }),
    commit: tx => call(`/databases/transactions/${e(tx)}`, "PATCH", { commit: true }),
    rollback: tx => call(`/databases/transactions/${e(tx)}`, "PATCH", { rollback: true }),
    get: (col, recordId, transactionId) => call(`${docs(col)}/${e(recordId)}` + (transactionId ? `?transactionId=${e(transactionId)}` : "")),
    list: (col, queries) => call(docs(col) + qs(queries)),
    create: (col, documentId, data, permissions, transactionId) => call(docs(col), "POST", { documentId, data, permissions, ...(transactionId ? { transactionId } : {}) }),
    update: (col, recordId, data, permissions, transactionId) => call(`${docs(col)}/${e(recordId)}`, "PATCH", { data, ...(permissions ? { permissions } : {}), ...(transactionId ? { transactionId } : {}) }),
    async memberRoles(teamId, userId) {
      try {
        const result = await call(`/teams/${e(teamId)}/memberships` + qs([equal("userId", userId), limit(1)]));
        return result.memberships.find(m => m.userId === userId && m.confirm === true)?.roles || [];
      } catch (e) { if (e.status === 404) return []; throw e; }
    },
    members: (teamId, queries) => call(`/teams/${e(teamId)}/memberships` + qs(queries)),
    async member(teamId, userId) {
      try {
        const result = await call(`/teams/${e(teamId)}/memberships` + qs([equal("userId", userId), limit(1)]));
        return result.memberships.some(m => m.userId === userId && m.confirm === true);
      } catch (e) { if (e.status === 404) return false; throw e; }
    },
  };
}
export default async function handler(context) {
  try { return await createHandler(restDependencies(process.env, context.req.headers || {}), process.env.PARTNER_REVIEWER_TEAM_ID || "partner_reviewers", process.env.CRM_ENABLED === "true")(context); }
  catch { return context.res.json({ success: false, error: "Partner service is not configured." }, 503); }
}
