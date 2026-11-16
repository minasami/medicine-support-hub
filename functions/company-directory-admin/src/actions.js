import { createHash } from "node:crypto";
import {
  DirectoryError,
  MERGE_STATUSES,
  OVERRIDE_KINDS,
  clip,
  isOfficialOverrideKind,
  mapPairDecisionIn,
  mapPairDecisionOut,
  normalizeSlug,
  requireAdmin,
  requireUser,
} from "./access.js";

const MAX_PAGE = 100;
const MAX_SLUGS = 100;
const MAX_BULK = 40;

export function pairSlot(left, right) {
  const slugs = [normalizeSlug(left), normalizeSlug(right)].filter(Boolean).sort();
  if (slugs.length !== 2 || slugs[0] === slugs[1]) {
    throw new DirectoryError(400, "A company pair needs two different slugs.");
  }
  return createHash("sha256").update(slugs.join("\0")).digest("hex");
}

export function pageLimit(value, fallback = 40) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), MAX_PAGE);
}

function nowIso() {
  return new Date().toISOString();
}

function requireSlug(value, label) {
  const slug = normalizeSlug(value);
  if (!slug) throw new DirectoryError(400, `${label} is required.`);
  if (slug.length > 128) throw new DirectoryError(400, `${label} is too long.`);
  return slug;
}

function uniqueSlugs(values) {
  const seen = new Set();
  const list = [];
  for (const value of Array.isArray(values) ? values : []) {
    const slug = normalizeSlug(value);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    list.push(slug);
    if (list.length >= MAX_SLUGS) break;
  }
  return list;
}

/** Pure: apply approved override rows onto directory entries. */
export function applyOverridesToEntries(entries, overrides, { includeHidden = true } = {}) {
  const bySlug = new Map((overrides || []).map((row) => [row.company_slug, row]));
  const result = [];
  for (const entry of entries || []) {
    const slug = entry.company_slug || entry.canonical_company_slug;
    const override = bySlug.get(slug);
    if (!override) {
      result.push({
        ...entry,
        canonical_company_slug: entry.canonical_company_slug || slug,
        is_alias: Boolean(entry.is_alias),
        is_hidden: Boolean(entry.is_hidden),
        official_verified: false,
      });
      continue;
    }
    if (override.override_kind === "hide" && !includeHidden) continue;
    const isAlias = override.override_kind === "alias";
    const official = isOfficialOverrideKind(override.override_kind);
    result.push({
      ...entry,
      display_name: override.display_name || entry.display_name,
      canonical_company_slug: override.canonical_slug || slug,
      is_alias: isAlias,
      is_hidden: override.override_kind === "hide",
      official_verified: official,
      official_display_name: official ? override.display_name || entry.display_name || null : null,
      verification_status: official ? "verified" : entry.verification_status || null,
    });
  }
  return result;
}

export async function handleAction(store, action, body, account, env = {}) {
  const name = String(action || body?.action || "").trim();
  switch (name) {
    case "list_approved_directory_overrides":
      return listOverrides(store, body, requireUser(account));
    case "search_company_directory_admin":
      return searchDirectoryAdmin(store, body, requireAdmin(account, env));
    case "admin_upsert_company_directory_override":
      return upsertOverride(store, body, requireAdmin(account, env));
    case "admin_merge_company_profiles":
      return mergeProfiles(store, body, requireAdmin(account, env));
    case "admin_bulk_merge_company_profiles":
      return bulkMerge(store, body, requireAdmin(account, env));
    case "admin_unmerge_company_profile":
      return unmergeProfile(store, body, requireAdmin(account, env));
    case "admin_review_company_pair":
      return reviewPair(store, body, requireAdmin(account, env));
    case "admin_undo_company_pair_review":
      return undoPairReview(store, body, requireAdmin(account, env));
    case "list_company_pair_reviews":
      return listPairReviews(store, body, requireAdmin(account, env));
    case "list_company_duplicate_candidates":
      return listDuplicateCandidates(store, body, requireAdmin(account, env));
    case "submit_company_merge_request":
      return submitMergeRequest(store, body, requireUser(account));
    case "list_company_merge_requests":
      return listMergeRequests(store, body, requireUser(account), env);
    case "review_company_merge_request":
      return reviewMergeRequest(store, body, requireAdmin(account, env));
    default:
      throw new DirectoryError(400, `Unknown action: ${name || "(missing)"}`);
  }
}

async function listOverrides(store, body) {
  const slugs = uniqueSlugs(body?.slugs || body?.p_slugs || []);
  if (slugs.length === 0) return { ok: true, overrides: [] };
  const overrides = await store.listOverridesBySlugs(slugs);
  return { ok: true, overrides };
}

async function searchDirectoryAdmin(store, body) {
  const entries = Array.isArray(body?.entries) ? body.entries : [];
  const slugs = uniqueSlugs([
    ...entries.map((entry) => entry?.company_slug),
    ...(body?.slugs || []),
  ]);
  const overrides = slugs.length ? await store.listOverridesBySlugs(slugs) : [];
  const includeHidden = body?.include_hidden !== false;
  return {
    ok: true,
    entries: applyOverridesToEntries(entries, overrides, { includeHidden }),
    overrides,
  };
}

function resolveOverrideKind(body, companySlug) {
  if (body?.p_is_hidden || body?.is_hidden) return "hide";
  const kind = String(body?.override_kind || body?.p_override_kind || "rename").trim();
  if (!OVERRIDE_KINDS.has(kind)) throw new DirectoryError(400, "Unknown override kind.");
  const canonical = requireSlug(body?.canonical_slug || body?.p_canonical_slug || companySlug, "canonical_slug");
  if (kind === "alias" && canonical === companySlug) {
    throw new DirectoryError(400, "An alias must point at a different canonical company.");
  }
  return kind;
}

async function upsertOverride(store, body, account) {
  const companySlug = requireSlug(body?.p_company_slug || body?.company_slug, "company_slug");
  const kind = resolveOverrideKind(body, companySlug);
  const canonical = requireSlug(
    body?.canonical_slug || body?.p_canonical_slug || companySlug,
    "canonical_slug",
  );
  const displayName = clip(body?.p_display_name || body?.display_name, 256) || null;
  const reason = clip(body?.p_reason || body?.reason, 1000) || null;
  const stamp = nowIso();
  const existing = await store.getOverrideBySlug(companySlug);
  const row = {
    company_slug: companySlug,
    canonical_slug: kind === "hide" ? companySlug : canonical,
    override_kind: kind,
    display_name: displayName,
    reason,
    created_by: existing?.created_by || account.$id,
    updated_by: account.$id,
    created_at: existing?.created_at || stamp,
    updated_at: stamp,
  };
  const saved = existing
    ? await store.updateOverride(existing.$id, row)
    : await store.createOverride(row);
  return { ok: true, override: saved };
}

async function writeMergeAlias(store, sourceSlug, targetSlug, account, reason) {
  if (sourceSlug === targetSlug) {
    throw new DirectoryError(400, "Source and target must be different companies.");
  }
  const stamp = nowIso();
  const sourceExisting = await store.getOverrideBySlug(sourceSlug);
  const alias = {
    company_slug: sourceSlug,
    canonical_slug: targetSlug,
    override_kind: "alias",
    display_name: sourceExisting?.display_name || null,
    reason: reason || "Platform administrator merge",
    created_by: sourceExisting?.created_by || account.$id,
    updated_by: account.$id,
    created_at: sourceExisting?.created_at || stamp,
    updated_at: stamp,
  };
  if (sourceExisting) await store.updateOverride(sourceExisting.$id, alias);
  else await store.createOverride(alias);

  const targetExisting = await store.getOverrideBySlug(targetSlug);
  const target = {
    company_slug: targetSlug,
    canonical_slug: targetSlug,
    override_kind: "merge_target",
    display_name: targetExisting?.display_name || null,
    reason: reason || "Platform administrator merge",
    created_by: targetExisting?.created_by || account.$id,
    updated_by: account.$id,
    created_at: targetExisting?.created_at || stamp,
    updated_at: stamp,
  };
  if (targetExisting) {
    if (targetExisting.override_kind !== "hide") {
      await store.updateOverride(targetExisting.$id, {
        ...target,
        override_kind: targetExisting.override_kind === "rename" ? "rename" : "merge_target",
        display_name: targetExisting.display_name || target.display_name,
      });
    }
  } else {
    await store.createOverride(target);
  }
}

async function mergeProfiles(store, body, account) {
  const sourceSlug = requireSlug(body?.p_source_slug || body?.source_slug, "source_slug");
  const targetSlug = requireSlug(body?.p_target_slug || body?.target_slug, "target_slug");
  const reason = clip(body?.p_reason || body?.reason, 1000) || "Platform administrator merge";
  await writeMergeAlias(store, sourceSlug, targetSlug, account, reason);
  const slot = pairSlot(sourceSlug, targetSlug);
  const existingReview = await store.getPairReview(slot);
  const review = {
    left_slug: [sourceSlug, targetSlug].sort()[0],
    right_slug: [sourceSlug, targetSlug].sort()[1],
    decision: "same",
    reviewed_by: account.$id,
    reviewed_at: nowIso(),
    note: reason,
    pair_slot: slot,
  };
  if (existingReview) await store.updatePairReview(existingReview.$id, review);
  else await store.createPairReview(review);
  return { ok: true, source_slug: sourceSlug, target_slug: targetSlug };
}

async function bulkMerge(store, body, account) {
  const targetSlug = requireSlug(body?.p_target_slug || body?.target_slug, "target_slug");
  const sources = uniqueSlugs(body?.p_source_slugs || body?.source_slugs || []).filter((slug) => slug !== targetSlug);
  if (sources.length === 0) throw new DirectoryError(400, "Select at least one company to merge.");
  if (sources.length > MAX_BULK) throw new DirectoryError(400, `Cannot merge more than ${MAX_BULK} companies at once.`);
  const reason = clip(body?.p_reason || body?.reason, 1000) || "Platform administrator bulk merge";
  for (const sourceSlug of sources) {
    await writeMergeAlias(store, sourceSlug, targetSlug, account, reason);
  }
  return { ok: true, target_slug: targetSlug, source_slugs: sources };
}

async function unmergeProfile(store, body, account) {
  const sourceSlug = requireSlug(body?.p_source_slug || body?.source_slug, "source_slug");
  const existing = await store.getOverrideBySlug(sourceSlug);
  if (!existing || existing.override_kind !== "alias") {
    throw new DirectoryError(404, "No merge alias exists for this company.");
  }
  await store.deleteOverride(existing.$id);
  return { ok: true, source_slug: sourceSlug, undone_by: account.$id };
}

async function reviewPair(store, body, account) {
  const left = requireSlug(body?.p_left_slug || body?.left_slug, "left_slug");
  const right = requireSlug(body?.p_right_slug || body?.right_slug, "right_slug");
  const decision = mapPairDecisionIn(body?.p_decision || body?.decision);
  const note = clip(body?.p_notes || body?.note, 2000) || null;
  const slot = pairSlot(left, right);
  const existing = await store.getPairReview(slot);
  const row = {
    left_slug: [left, right].sort()[0],
    right_slug: [left, right].sort()[1],
    decision,
    reviewed_by: account.$id,
    reviewed_at: nowIso(),
    note,
    pair_slot: slot,
  };
  const saved = existing
    ? await store.updatePairReview(existing.$id, row)
    : await store.createPairReview(row);
  return { ok: true, review: { ...saved, decision: mapPairDecisionOut(saved.decision) } };
}

async function undoPairReview(store, body, account) {
  const left = requireSlug(body?.p_left_slug || body?.left_slug, "left_slug");
  const right = requireSlug(body?.p_right_slug || body?.right_slug, "right_slug");
  const slot = pairSlot(left, right);
  const existing = await store.getPairReview(slot);
  if (!existing) throw new DirectoryError(404, "No review exists for this company pair.");
  await store.deletePairReview(existing.$id);
  return { ok: true, left_slug: left, right_slug: right, undone_by: account.$id };
}

async function listPairReviews(store, body) {
  const left = normalizeSlug(body?.p_left_slug || body?.left_slug);
  const right = normalizeSlug(body?.p_right_slug || body?.right_slug);
  const limit = pageLimit(body?.p_limit || body?.limit, 100);
  const query = clip(body?.p_query || body?.query, 128).toLowerCase();
  let rows;
  if (left && right) {
    const found = await store.getPairReview(pairSlot(left, right));
    rows = found ? [found] : [];
  } else {
    rows = await store.listPairReviews({ limit });
  }
  if (query) {
    rows = rows.filter((row) =>
      [row.left_slug, row.right_slug, row.left_name, row.right_name, row.note]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(query)),
    );
  }
  return {
    ok: true,
    reviews: rows.map((row) => ({
      ...row,
      decision: mapPairDecisionOut(row.decision),
      notes: row.note || null,
    })),
  };
}

async function listDuplicateCandidates(store, body) {
  const limit = pageLimit(body?.p_limit || body?.limit, 100);
  const provided = Array.isArray(body?.candidates) ? body.candidates.slice(0, limit) : [];
  const reviews = await store.listPairReviews({ limit: MAX_PAGE });
  const reviewed = new Set(reviews.map((row) => row.pair_slot));
  if (provided.length > 0) {
    const filtered = provided.filter((row) => {
      try {
        return !reviewed.has(pairSlot(row.left_slug, row.right_slug));
      } catch {
        return false;
      }
    });
    return { ok: true, candidates: filtered };
  }
  const pending = await store.listMergeRequestsByStatus("pending", limit);
  return {
    ok: true,
    candidates: pending.map((row) => ({
      left_slug: row.source_slug,
      left_name: row.source_slug,
      left_products: 0,
      left_official: false,
      right_slug: row.target_slug,
      right_name: row.target_slug,
      right_products: 0,
      right_official: false,
      match_reason: "pending_merge_request",
      score: row.similarity_score || 0,
    })),
  };
}

async function submitMergeRequest(store, body, account) {
  const sourceSlug = requireSlug(body?.p_source_slug || body?.source_slug, "source_slug");
  const targetSlug = requireSlug(body?.p_target_slug || body?.target_slug, "target_slug");
  if (sourceSlug === targetSlug) throw new DirectoryError(400, "Source and target must be different companies.");
  const classification = clip(body?.p_classification || body?.classification, 80);
  const justification = clip(body?.p_justification || body?.justification, 1800);
  const evidence = Array.isArray(body?.p_evidence_urls)
    ? body.p_evidence_urls.map((item) => String(item).trim()).filter(Boolean).join("\n")
    : clip(body?.p_evidence || "", 400);
  const note = clip([classification, justification, evidence].filter(Boolean).join("\n"), 2000) || null;
  const existing = await store.findMergeRequestPair(sourceSlug, targetSlug);
  if (existing && existing.status === "pending") {
    throw new DirectoryError(409, "A pending merge request already exists for this pair.");
  }
  const stamp = nowIso();
  const row = await store.createMergeRequest({
    source_slug: sourceSlug,
    target_slug: targetSlug,
    status: "pending",
    similarity_score: Number.isFinite(Number(body?.similarity_score)) ? Number(body.similarity_score) : null,
    requested_by: account.$id,
    reviewed_by: null,
    review_note: note,
    created_at: stamp,
    reviewed_at: null,
  });
  return { ok: true, request: serializeMergeRequest(row) };
}

async function listMergeRequests(store, body, account, env) {
  const { isDirectoryAdmin } = await import("./access.js");
  const limit = pageLimit(body?.p_limit || body?.limit, 100);
  const sourceSlug = normalizeSlug(body?.source_slug || body?.p_source_slug);
  const status = String(body?.status || body?.p_status || "").trim();
  let rows = [];
  if (status && MERGE_STATUSES.has(status)) {
    rows = await store.listMergeRequestsByStatus(status, limit);
  } else if (sourceSlug) {
    rows = await store.listMergeRequestsBySource(sourceSlug, limit);
  } else if (isDirectoryAdmin(account, env)) {
    for (const value of ["pending", "approved", "rejected", "undone"]) {
      const page = await store.listMergeRequestsByStatus(value, limit);
      rows.push(...page);
      if (rows.length >= limit) break;
    }
    rows = rows.slice(0, limit);
  } else {
    throw new DirectoryError(400, "source_slug or status is required.");
  }
  if (!isDirectoryAdmin(account, env)) {
    rows = rows.filter((row) => row.requested_by === account.$id);
  }
  return { ok: true, requests: rows.map(serializeMergeRequest) };
}

async function reviewMergeRequest(store, body, account) {
  const id = String(body?.p_request_id || body?.request_id || "").trim();
  if (!id) throw new DirectoryError(400, "request_id is required.");
  const decisionRaw = String(body?.p_decision || body?.decision || "").trim().toLowerCase();
  const approved = decisionRaw === "approve" || decisionRaw === "approved";
  const rejected = decisionRaw === "refuse" || decisionRaw === "reject" || decisionRaw === "rejected";
  if (!approved && !rejected) throw new DirectoryError(400, "Decision must be approve or refuse.");
  const existing = await store.getMergeRequest(id);
  if (!existing) throw new DirectoryError(404, "Merge request not found.");
  if (existing.status !== "pending") throw new DirectoryError(409, "This merge request was already reviewed.");
  const note = clip(body?.p_notes || body?.review_note, 2000) || existing.review_note || null;
  const stamp = nowIso();
  if (approved) {
    await writeMergeAlias(store, existing.source_slug, existing.target_slug, account, note || "Approved merge request");
  }
  const saved = await store.updateMergeRequest(id, {
    ...existing,
    status: approved ? "approved" : "rejected",
    reviewed_by: account.$id,
    review_note: note,
    reviewed_at: stamp,
  });
  return { ok: true, request: serializeMergeRequest(saved) };
}

export function serializeMergeRequest(row) {
  const lines = String(row.review_note || "").split("\n");
  return {
    id: row.$id || row.id,
    source_slug: row.source_slug,
    target_slug: row.target_slug,
    source_company_slug: row.source_slug,
    target_company_slug: row.target_slug,
    requested_classification: lines[0] || "",
    justification: lines.slice(1).join("\n").trim(),
    evidence_urls: [],
    status: row.status,
    review_notes: row.review_note || null,
    review_note: row.review_note || null,
    requested_by: row.requested_by,
    reviewed_by: row.reviewed_by || null,
    created_at: row.created_at,
    reviewed_at: row.reviewed_at || null,
    similarity_score: row.similarity_score ?? null,
  };
}
