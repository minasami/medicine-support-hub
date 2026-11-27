/**
 * processContribution — barcode wiki + TrustScore gate.
 *
 * Triggers:
 *   - databases.medicine_support_hub.collections.drug_contributions.documents.*.create
 *   - databases.medicine_support_hub.collections.drug_contributions.documents.*.update
 *   - HTTP POST { contribution_id } | { process_pending: true } | { vote: ... }
 *
 * TrustScore:
 *   Approved*3 - Rejected*5 + AccountAgeDays/30 + IsVerifiedRep*20 + IsPharmacist*30
 * Auto-approve when score > 50.
 *
 * Safety / governance:
 *   - Contributions start as pending. Low-trust stays pending for admin.
 *   - link_barcode: writes barcode onto an existing medicine only if empty or same.
 *   - create_product: creates a medicines row with lifecycle_status=pending_review
 *     (not published). Public catalog treats missing lifecycle as legacy-visible.
 *   - Never overwrites a different existing barcode without admin.
 *   - Document permissions follow status: approved/applied include read("any");
 *     pending/rejected stay owner + reviewers. The 5th updateDocument argument
 *     replaces $permissions (node-appwrite 14). Omitted permissions would leave
 *     the previous ACL in place.
 *
 * Env:
 *   APPWRITE_ENDPOINT / APPWRITE_FUNCTION_API_ENDPOINT
 *   APPWRITE_PROJECT_ID / APPWRITE_FUNCTION_PROJECT_ID
 *   APPWRITE_API_KEY (or function scopes: documents.read/write, users.read)
 *   APPWRITE_DATABASE_ID=medicine_support_hub
 */

import { Client, Databases, ID, Query, Users } from "node-appwrite";
import {
  contributionPermissionPatch,
  contributionUpdate,
} from "./contribution-permissions.js";
import {
  GuardError,
  actorFor,
  clientClaimReset,
  contributionPlan,
  loadReviewerStatus,
  requestContext,
  HOLD_NOTE,
  routeRequest,
  untrustedFields,
} from "./contribution-guard.js";

const DB = process.env.APPWRITE_DATABASE_ID || "medicine_support_hub";
const COL_CONTRIB = process.env.DRUG_CONTRIBUTIONS_COLLECTION_ID || "drug_contributions";
const COL_TRUST = process.env.USER_TRUST_COLLECTION_ID || "user_trust";
const COL_MED = process.env.MEDICINES_COLLECTION_ID || "medicines";
const COL_ANN = process.env.ANNOTATIONS_COLLECTION_ID || "annotations";
const THRESHOLD = Number(process.env.TRUST_AUTO_APPROVE_THRESHOLD || 50);
const HIGH_TRUST_VOTERS = Number(process.env.RLAIF_HIGH_TRUST_VOTERS || 3);

/** Thrown when a permission or status write fails, so the run reports failure. */
export class ContributionWriteError extends Error {
  constructor(message, cause) {
    super(message);
    this.status = 502;
    this.cause = cause;
  }
}

async function updateContribution(db, contrib, data, status, log) {
  const patch = contributionUpdate(contrib, data, status);
  try {
    await db.updateDocument(DB, COL_CONTRIB, contrib.$id, patch.data, patch.permissions);
  } catch (e) {
    log?.(`contrib update ${contrib.$id}: ${e.message || e}`);
    throw new ContributionWriteError(`Could not update contribution: ${e.message || e}`, e);
  }
  return { ...contrib, ...patch.data, $permissions: patch.permissions };
}

async function ensureContributionPermissions(db, contrib, status, log) {
  const patch = contributionPermissionPatch(contrib, status);
  if (!patch) return false;
  try {
    await db.updateDocument(DB, COL_CONTRIB, contrib.$id, patch.data, patch.permissions);
  } catch (e) {
    log?.(`contrib permissions ${contrib.$id}: ${e.message || e}`);
    throw new ContributionWriteError(`Could not set contribution permissions: ${e.message || e}`, e);
  }
  return true;
}

function json(res, status, body) {
  return res.json(body, status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,x-appwrite-project,x-appwrite-key",
  });
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body);
  } catch {
    return {};
  }
}

function getClient() {
  const endpoint =
    process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_ENDPOINT;
  const project =
    process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID;
  const key =
    process.env.APPWRITE_API_KEY || process.env.APPWRITE_FUNCTION_API_KEY;
  if (!endpoint || !project || !key) return null;
  return new Client().setEndpoint(endpoint).setProject(project).setKey(key);
}

export function computeTrustScore({
  approved = 0,
  rejected = 0,
  accountAgeDays = 0,
  isVerifiedRep = 0,
  isPharmacist = 0,
} = {}) {
  const a = Math.max(0, Number(approved) || 0);
  const r = Math.max(0, Number(rejected) || 0);
  const age = Math.max(0, Number(accountAgeDays) || 0);
  const ver = isVerifiedRep === true || Number(isVerifiedRep) === 1 ? 1 : 0;
  const pharm = isPharmacist === true || Number(isPharmacist) === 1 ? 1 : 0;
  return Math.round((a * 3 - r * 5 + age / 30 + ver * 20 + pharm * 30) * 100) / 100;
}

function parsePayload(raw) {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

function eventDocument(body) {
  const nested =
    typeof body.data === "string"
      ? (() => {
          try {
            return JSON.parse(body.data);
          } catch {
            return {};
          }
        })()
      : body.data || body;
  if (nested && (nested.$id || nested.barcode || nested.contributor_id)) return nested;
  if (body && (body.$id || body.barcode)) return body;
  return null;
}

async function loadUserHints(users, userId, log) {
  const hints = {
    accountCreatedAt: null,
    isPharmacist: false,
    isVerifiedRep: false,
    labels: [],
  };
  if (!users || !userId) return hints;
  try {
    const user = await users.get(userId);
    hints.accountCreatedAt = user.$createdAt || null;
    const labels = Array.isArray(user.labels) ? user.labels.map((l) => String(l).toLowerCase()) : [];
    hints.labels = labels;
    hints.isPharmacist = labels.some((l) =>
      ["pharmacist", "pharm", "pharmacy"].includes(l),
    );
    hints.isVerifiedRep = labels.some((l) =>
      ["verified_rep", "verified-rep", "company_rep", "verified"].includes(l),
    );
    const prefs = user.prefs && typeof user.prefs === "object" ? user.prefs : {};
    if (prefs.is_pharmacist === true || prefs.isPharmacist === true) hints.isPharmacist = true;
    if (prefs.is_verified_rep === true || prefs.isVerifiedRep === true) hints.isVerifiedRep = true;
    const role = String(prefs.role || prefs.user_role || "").toLowerCase();
    if (role === "pharmacist") hints.isPharmacist = true;
  } catch (e) {
    log?.(`users.get ${userId}: ${e.message || e}`);
  }
  return hints;
}

function ageDays(createdAt) {
  if (!createdAt) return 0;
  const t = Date.parse(String(createdAt));
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, (Date.now() - t) / 86_400_000);
}

async function upsertTrust(db, userId, hints, bump, log) {
  let existing = null;
  try {
    existing = await db.getDocument(DB, COL_TRUST, userId);
  } catch {
    try {
      const list = await db.listDocuments(DB, COL_TRUST, [
        Query.equal("user_id", userId),
        Query.limit(1),
      ]);
      existing = list.documents?.[0] || null;
    } catch {
      existing = null;
    }
  }

  const approved =
    (existing ? Number(existing.approved_count) || 0 : 0) + (bump?.approved || 0);
  const rejected =
    (existing ? Number(existing.rejected_count) || 0 : 0) + (bump?.rejected || 0);
  const isPharmacist =
    hints.isPharmacist ||
    existing?.is_pharmacist === true ||
    Number(existing?.is_pharmacist) === 1;
  const isVerifiedRep =
    hints.isVerifiedRep ||
    existing?.is_verified_rep === true ||
    Number(existing?.is_verified_rep) === 1;
  const createdAt =
    existing?.account_created_at || hints.accountCreatedAt || new Date().toISOString();
  const score = computeTrustScore({
    approved,
    rejected,
    accountAgeDays: ageDays(createdAt),
    isVerifiedRep,
    isPharmacist,
  });

  const payload = {
    user_id: userId,
    approved_count: approved,
    rejected_count: rejected,
    account_created_at: createdAt,
    is_verified_rep: isVerifiedRep,
    is_pharmacist: isPharmacist,
    trust_score: score,
    updated_at: new Date().toISOString(),
  };

  try {
    if (existing) {
      await db.updateDocument(DB, COL_TRUST, existing.$id, payload);
    } else {
      await db.createDocument(DB, COL_TRUST, userId, payload);
    }
  } catch (e) {
    log?.(`upsertTrust: ${e.message || e}`);
    if (!existing) {
      try {
        await db.createDocument(DB, COL_TRUST, ID.unique(), payload);
      } catch (e2) {
        log?.(`upsertTrust create: ${e2.message || e2}`);
      }
    }
  }
  return { ...payload, $id: existing?.$id || userId };
}

async function applyLinkBarcode(db, contrib, log) {
  const payload = parsePayload(contrib.payload);
  const barcode = String(contrib.barcode || payload.barcode || "").replace(/\D/g, "");
  const medicineId = contrib.medicine_id || payload.medicine_id || "";
  const canonicalId = contrib.canonical_id || payload.canonical_id;
  if (!barcode) return { applied: false, reason: "missing_barcode" };

  let doc = null;
  if (medicineId) {
    try {
      doc = await db.getDocument(DB, COL_MED, medicineId);
    } catch {
      doc = null;
    }
  }
  if (!doc && canonicalId) {
    const list = await db.listDocuments(DB, COL_MED, [
      Query.equal("canonical_id", Number(canonicalId)),
      Query.limit(1),
    ]);
    doc = list.documents?.[0] || null;
  }
  if (!doc) return { applied: false, reason: "medicine_not_found" };

  const current = String(doc.barcode || "").replace(/\D/g, "");
  if (current && current !== barcode) {
    return {
      applied: false,
      reason: "barcode_conflict",
      medicine_id: doc.$id,
      existing_barcode: current,
    };
  }
  if (current === barcode) {
    return { applied: true, reason: "already_set", medicine_id: doc.$id };
  }

  const patch = { barcode };
  await db.updateDocument(DB, COL_MED, doc.$id, patch);
  log?.(`linked barcode ${barcode} → ${doc.$id}`);
  return { applied: true, medicine_id: doc.$id, barcode };
}

async function applyCreateProduct(db, contrib, log) {
  const payload = parsePayload(contrib.payload);
  const barcode = String(contrib.barcode || payload.barcode || "").replace(/\D/g, "");
  const nameEn = String(payload.name_en || contrib.name_en || "").trim();
  if (!barcode || !nameEn) return { applied: false, reason: "missing_name_or_barcode" };

  const existing = await db.listDocuments(DB, COL_MED, [
    Query.equal("barcode", barcode),
    Query.limit(1),
  ]);
  if (existing.documents?.length) {
    return {
      applied: false,
      reason: "barcode_already_on_catalog",
      medicine_id: existing.documents[0].$id,
    };
  }

  const canonicalId =
    Number(payload.canonical_id) ||
    Number(contrib.canonical_id) ||
    800_000_000 + (Number(barcode.slice(-8)) || Math.floor(Date.now() % 100_000_000));

  const doc = {
    canonical_id: canonicalId,
    name_en: nameEn.slice(0, 256),
    name_ar: String(payload.name_ar || contrib.name_ar || "").slice(0, 256) || undefined,
    manufacturer: String(payload.manufacturer || "").slice(0, 256) || undefined,
    scientific_name: String(payload.scientific_name || "").slice(0, 256) || undefined,
    barcode,
    lifecycle_status: "pending_review",
    source_kind: "community_contribution",
    contributed_by_user_id: contrib.contributor_id || undefined,
  };

  let created;
  try {
    created = await db.createDocument(DB, COL_MED, ID.unique(), doc);
  } catch (e) {
    const msg = String(e.message || e);
    if (/lifecycle_status|source_kind|contributed_by_user_id|unknown attribute/i.test(msg)) {
      const slim = {
        canonical_id: canonicalId,
        name_en: doc.name_en,
        name_ar: doc.name_ar,
        manufacturer: doc.manufacturer,
        scientific_name: doc.scientific_name,
        barcode,
      };
      created = await db.createDocument(DB, COL_MED, ID.unique(), slim);
    } else {
      throw e;
    }
  }
  log?.(`created pending medicine ${created.$id} barcode=${barcode}`);
  return {
    applied: true,
    medicine_id: created.$id,
    canonical_id: canonicalId,
    lifecycle_status: "pending_review",
  };
}

export async function processOne(db, users, original, log, actor) {
  if (!actor || typeof actor !== "object") throw new GuardError(500, "processOne needs an actor.");
  const plan = contributionPlan(original, actor);
  if (plan.mode === "deny") {
    throw new GuardError(403, "Only the contributor or a reviewer can process this contribution.");
  }
  if (plan.mode === "noop") {
    return {
      id: original.$id,
      status: String(original.status || "pending").trim().toLowerCase(),
      trust_score: original.trust_score_at_submit ?? undefined,
      skipped: true,
      reason: plan.reason,
    };
  }
  if (plan.mode === "hold") {
    log?.(`contrib ${original.$id}: never processed by an event; held for console review`);
    await updateContribution(
      db,
      original,
      { ...clientClaimReset(), status: "held", notes: HOLD_NOTE, trust_score_at_submit: null },
      "held",
      log,
    );
    return { id: original.$id, status: "held", skipped: true, reason: plan.reason };
  }
  // Non-reviewer actor: every write below carries these, overwriting any client-set review state.
  const sanitize = plan.mode === "sanitize_then_process" ? untrustedFields(actor) : null;
  const contrib = sanitize ? { ...original, ...sanitize } : original;

  const status = String(contrib.status || "pending").trim().toLowerCase();
  const userId = String(contrib.contributor_id || "");
  const kind = String(contrib.kind || contrib.action || "create_product");

  if (status === "rejected") {
    await ensureContributionPermissions(db, contrib, "rejected", log);
    return { id: contrib.$id, status: "rejected", skipped: true };
  }
  if (status === "held") {
    await ensureContributionPermissions(db, contrib, "held", log);
    return { id: contrib.$id, status: "held", skipped: true };
  }
  if (status === "approved" && contrib.applied_at) {
    await ensureContributionPermissions(db, contrib, "approved", log);
    return { id: contrib.$id, status: "approved", skipped: true };
  }

  const hints = await loadUserHints(users, userId, log);
  const trust = userId
    ? await upsertTrust(db, userId, hints, null, log)
    : { trust_score: 0 };
  const score = Number(trust.trust_score) || 0;
  const highTrust = score > THRESHOLD;

  // Only console/API-key writes and verified reviewers may force an approval.
  const adminForce = status === "approved" && actor.trusted === true;
  if (status === "approved" && !adminForce) {
    // Defensive: an untrusted approved row should already have been reset.
    throw new GuardError(403, "Only a reviewer can approve a contribution.");
  }
  if (!highTrust && !adminForce) {
    const scoreStale =
      contrib.trust_score_at_submit == null || contrib.trust_score_at_submit !== score;
    const permissionsStale = contributionPermissionPatch(contrib, "pending") != null;
    if (sanitize || scoreStale || permissionsStale) {
      await updateContribution(
        db,
        contrib,
        { ...(sanitize || {}), status: "pending", trust_score_at_submit: score },
        "pending",
        log,
      );
    }
    return {
      id: contrib.$id,
      status: "pending",
      trust_score: score,
      auto_approved: false,
      reason: "trust_score_not_above_threshold",
    };
  }

  let apply = { applied: false };
  try {
    if (kind === "link_barcode" || kind === "add_to_existing") {
      apply = await applyLinkBarcode(db, contrib, log);
    } else {
      apply = await applyCreateProduct(db, contrib, log);
    }
  } catch (e) {
    log?.(`apply failed: ${e.message || e}`);
    apply = { applied: false, reason: String(e.message || e) };
  }

  const conflict = apply.reason === "barcode_conflict";
  const nextStatus = apply.applied && !conflict ? "approved" : "pending";
  const now = new Date().toISOString();

  const update = {
    ...(sanitize || {}),
    status: nextStatus,
    trust_score_at_submit: score,
  };
  if (apply.medicine_id) update.medicine_id = apply.medicine_id;
  if (apply.canonical_id) update.canonical_id = apply.canonical_id;
  if (nextStatus === "approved") {
    update.reviewed_at = now;
    update.reviewed_by = highTrust && !adminForce ? "processContribution" : contrib.reviewed_by || "admin";
    update.applied_at = now;
  }
  if (apply.reason) update.notes = String(apply.reason).slice(0, 512);
  else if (nextStatus === "approved" && contrib.notes === HOLD_NOTE) update.notes = null; // drop only the hold note

  await updateContribution(db, contrib, update, nextStatus, log);

  if (nextStatus === "approved" && userId && status !== "approved") {
    await upsertTrust(db, userId, hints, { approved: 1 }, log);
  }

  return {
    id: contrib.$id,
    status: nextStatus,
    trust_score: score,
    auto_approved: highTrust && nextStatus === "approved",
    apply,
  };
}

async function tallyAnnotationVotes(db, users, annotation, log) {
  const votes = Array.isArray(annotation.votes) ? annotation.votes : [];
  let approve = 0;
  let reject = 0;
  const seen = new Set();
  for (const raw of votes) {
    const s = String(raw || "");
    const [uid, ballot] = s.includes(":") ? s.split(":") : [s, "up"];
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const hints = await loadUserHints(users, uid, log);
    const trust = await upsertTrust(db, uid, hints, null, log);
    if (Number(trust.trust_score) <= THRESHOLD) continue;
    if (ballot === "down" || ballot === "reject" || ballot === "no") reject += 1;
    else approve += 1;
  }
  let next = annotation.status || "pending";
  if (approve >= HIGH_TRUST_VOTERS) next = "approved";
  else if (reject >= HIGH_TRUST_VOTERS) next = "rejected";
  if (next !== annotation.status) {
    try {
      await db.updateDocument(DB, COL_ANN, annotation.$id, { status: next });
    } catch (e) {
      log?.(`annotation status: ${e.message || e}`);
    }
  }
  return { approve, reject, status: next, high_trust_needed: HIGH_TRUST_VOTERS };
}

/** Request handler with injectable services, so tests can drive it end to end. */
export async function handle({ req, res, log, error, db, users, env = process.env }) {
  const body = parseBody(req);

  let routeInfo;
  try {
    routeInfo = routeRequest(requestContext(req.headers), body, req.method);
  } catch (e) {
    const status = e instanceof GuardError ? e.status : 400;
    return json(res, status, { success: false, error: String(e.message || e) });
  }

  try {
    const reviewer = routeInfo.userId
      ? await loadReviewerStatus(users, routeInfo.userId, env, log)
      : false;
    const actor = actorFor(routeInfo, reviewer);

    if (routeInfo.route === "vote") {
      const ann = await db.getDocument(DB, COL_ANN, body.annotation_id);
      const tally = await tallyAnnotationVotes(db, users, ann, log);
      return json(res, 200, { success: true, annotation_id: ann.$id, tally });
    }

    if (routeInfo.route === "event") {
      const eventName = String(routeInfo.event || "");
      if (routeInfo.eventDatabase !== DB || routeInfo.eventCollection !== COL_CONTRIB || !routeInfo.eventDocId) {
        return json(res, 400, { success: false, error: "Unsupported event" });
      }
      const eventDocId = routeInfo.eventDocId;
      const eventDoc = eventDocument(body);
      if (eventDoc?.$id && eventDoc.$id !== eventDocId) {
        return json(res, 400, { success: false, error: "Event payload does not match the event" });
      }
      // Always act on the stored row, never on the payload.
      const latest = await db.getDocument(DB, COL_CONTRIB, eventDocId);
      const isUpdateEvent = routeInfo.eventKind === "update";
      if (actor.trusted) {
        // Skip update-event loops from our own writes unless admin just approved.
        if (
          isUpdateEvent &&
          String(latest.status || "").trim().toLowerCase() !== "approved" &&
          latest.applied_at
        ) {
          await ensureContributionPermissions(
            db,
            latest,
            String(latest.status || "pending").trim().toLowerCase(),
            log,
          );
          return json(res, 200, { success: true, skipped: true, reason: "already_applied" });
        }
        if (
          isUpdateEvent &&
          String(latest.status || "pending").trim().toLowerCase() === "pending" &&
          latest.trust_score_at_submit != null &&
          latest.notes
        ) {
          await ensureContributionPermissions(db, latest, "pending", log);
          return json(res, 200, { success: true, skipped: true, reason: "pending_already_scored" });
        }
      }
      const result = await processOne(db, users, latest, log, actor);
      return json(res, 200, { success: true, result, event: eventName });
    }

    if (routeInfo.route === "contribution") {
      const doc = await db.getDocument(DB, COL_CONTRIB, routeInfo.contributionId);
      const result = await processOne(db, users, doc, log, actor);
      return json(res, 200, { success: true, result });
    }

    if (routeInfo.route === "pending") {
      if (!actor.trusted) {
        return json(res, 403, { success: false, error: "Only a reviewer can process the pending queue." });
      }
      const pending = await db.listDocuments(DB, COL_CONTRIB, [
        Query.equal("status", "pending"),
        Query.limit(25),
      ]);
      const results = [];
      let failed = 0;
      for (const doc of pending.documents || []) {
        try {
          results.push(await processOne(db, users, doc, log, actor));
        } catch (e) {
          failed += 1;
          error?.(`contrib ${doc.$id}: ${e.message || e}`);
          results.push({ id: doc.$id, error: String(e.message || e) });
        }
      }
      return json(res, failed ? 502 : 200, {
        success: failed === 0,
        failed,
        processed: results.length,
        results,
        threshold: THRESHOLD,
      });
    }

    return json(res, 400, {
      success: false,
      error: "Pass contribution_id, process_pending, or rely on collection events",
    });
  } catch (e) {
    error?.(e.message || e);
    const raw = Number(e?.status ?? e?.code);
    const status = raw >= 400 && raw < 600 ? raw : 500;
    return json(res, status, { success: false, error: String(e.message || e) });
  }
};

export default async ({ req, res, log, error }) => {
  if (req.method === "OPTIONS") return json(res, 204, {});
  const client = getClient();
  if (!client) {
    return json(res, 500, {
      success: false,
      error: "Missing Appwrite endpoint/project/key",
    });
  }
  return handle({ req, res, log, error, db: new Databases(client), users: new Users(client) });
};
