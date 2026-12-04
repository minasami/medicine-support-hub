/**
 * Client helpers for barcode-wiki contributions → drug_contributions + processContribution.
 */
import { ID, ExecutionMethod } from "appwrite";
import { account, databases, functions } from "@/lib/appwrite";
import { CLAIM_REVIEWER_TEAM_ID, contributionDocumentPermissions } from "@/lib/claim-access";
import {
  contributionProcessingWarning,
  contributionStampWarning,
  type ContributionWarning,
} from "@/lib/contribution-review";
import { fetchMedicinesPage, type MedicineListItem } from "@/lib/medicines-appwrite-page";
import { computeTrustScore, shouldAutoApprove, accountAgeDaysFrom } from "@/lib/trust-score";
import { backendFor } from "@/lib/aws-phase2/backends";
import { createDrugContributionViaAws, readOwnTrustScoreViaAws } from "@/lib/aws-phase2/contributions";

const DATABASE_ID =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_APPWRITE_DATABASE_ID) ||
  "medicine_support_hub";
const COL_CONTRIB = "drug_contributions";
const COL_TRUST = "user_trust";

export type ContributionKind = "link_barcode" | "create_product";

export type ContributionPayload = {
  barcode: string;
  kind: ContributionKind;
  medicine_id?: string;
  canonical_id?: number | null;
  name_en?: string;
  name_ar?: string;
  manufacturer?: string;
  scientific_name?: string;
  notes?: string;
};

export type ContributionResult = {
  id: string;
  status: string;
  auto_approved?: boolean;
  trust_score?: number;
  /** Set when the post-submit review check failed. The row itself was saved. */
  warning?: ContributionWarning;
};

export async function currentUserId(): Promise<string | null> {
  try {
    const user = await account.get();
    return user?.$id || null;
  } catch {
    return null;
  }
}

export async function searchMedicinesForWiki(query: string): Promise<MedicineListItem[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const page = await fetchMedicinesPage({ limit: 12, filters: { query: term } });
  return page.items || [];
}

export async function readTrustScore(userId: string): Promise<number | null> {
  // AWS: the API only returns the caller's own trust row; callers pass the signed-in user's id.
  if (backendFor("contributions") === "aws") return readOwnTrustScoreViaAws();
  try {
    const doc = await databases.getDocument(DATABASE_ID, COL_TRUST, userId);
    if (doc?.trust_score != null) return Number(doc.trust_score);
  } catch {
    try {
      const { Query } = await import("appwrite");
      const list = await databases.listDocuments(DATABASE_ID, COL_TRUST, [
        Query.equal("user_id", userId),
        Query.limit(1),
      ]);
      const d = list.documents?.[0];
      if (d?.trust_score != null) return Number(d.trust_score);
    } catch {
      /* none */
    }
  }
  return null;
}

export async function createDrugContribution(
  input: ContributionPayload,
): Promise<ContributionResult> {
  const user = await account.get();
  const userId = user.$id;
  const barcode = String(input.barcode || "").replace(/\D/g, "");
  if (barcode.length < 8) throw new Error("Barcode must be at least 8 digits");
  if (input.kind === "create_product" && !String(input.name_en || "").trim()) {
    throw new Error("Product name is required");
  }
  if (input.kind === "link_barcode" && !input.medicine_id && !input.canonical_id) {
    throw new Error("Pick an existing medicine");
  }

  if (backendFor("contributions") === "aws") {
    return createDrugContributionViaAws({
      barcode,
      kind: input.kind,
      medicine_id: input.medicine_id || undefined,
      canonical_id:
        input.canonical_id != null && Number.isFinite(Number(input.canonical_id))
          ? Number(input.canonical_id)
          : undefined,
      name_en: input.name_en?.trim() || undefined,
      name_ar: input.name_ar?.trim() || undefined,
      manufacturer: input.manufacturer?.trim() || undefined,
      scientific_name: input.scientific_name?.trim() || undefined,
      notes: input.notes?.trim() || undefined,
    });
  }

  const storedTrust = await readTrustScore(userId);
  const fallbackScore = computeTrustScore({
    accountAgeDays: accountAgeDaysFrom(user.$createdAt),
    isPharmacist: Array.isArray(user.labels)
      ? user.labels.some((l: string) => /pharm/i.test(l))
      : false,
    isVerifiedRep: Array.isArray(user.labels)
      ? user.labels.some((l: string) => /verif/i.test(l))
      : false,
  });
  const trustScore = storedTrust ?? fallbackScore;

  const payload = {
    barcode,
    kind: input.kind,
    medicine_id: input.medicine_id || undefined,
    canonical_id: input.canonical_id ?? undefined,
    name_en: input.name_en?.trim() || undefined,
    name_ar: input.name_ar?.trim() || undefined,
    manufacturer: input.manufacturer?.trim() || undefined,
    scientific_name: input.scientific_name?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
  };

  const doc = await databases.createDocument(
    DATABASE_ID,
    COL_CONTRIB,
    ID.unique(),
    {
      barcode,
      medicine_id: input.medicine_id || undefined,
      canonical_id:
        input.canonical_id != null && Number.isFinite(Number(input.canonical_id))
          ? Number(input.canonical_id)
          : undefined,
      kind: input.kind,
      payload: JSON.stringify(payload),
      contributor_id: userId,
      status: "pending",
      created_at: new Date().toISOString(),
      trust_score_at_submit: trustScore,
      name_en: input.name_en?.trim() || undefined,
      name_ar: input.name_ar?.trim() || undefined,
    },
    // Pending create: the contributor only (a browser session cannot grant
    // reviewer roles it does not hold). processContribution adds the reviewer
    // reads, and read("any") once the row is approved, and drops it if rejected.
    contributionDocumentPermissions(userId),
  );

  let processed: { status?: string; auto_approved?: boolean; trust_score?: number } | null =
    null;
  let warning: ContributionWarning | null = null;
  try {
    const execution = await functions.createExecution(
      "processContribution",
      JSON.stringify({ contribution_id: doc.$id }),
      false,
      "/",
      ExecutionMethod.POST,
    );
    warning = execution
      ? contributionProcessingWarning(execution)
      : contributionProcessingWarning(null, new Error("empty response"));
    if (!warning) {
      const raw = execution.responseBody || "{}";
      const data = typeof raw === "string" ? JSON.parse(raw) : raw;
      processed = (data && (data.result || data)) || null;
      // The browser cannot grant reviewer reads, so confirm the function did. The
      // owner can read their own row. If this read fails we simply cannot verify.
      try {
        const stamped = await databases.getDocument(DATABASE_ID, COL_CONTRIB, doc.$id);
        warning = contributionStampWarning(stamped.$permissions, CLAIM_REVIEWER_TEAM_ID);
      } catch {
        /* cannot verify; the create event still runs */
      }
    }
  } catch (e) {
    // The create event on drug_contributions is the fallback; tell the user.
    warning = contributionProcessingWarning(null, e);
  }

  return {
    id: doc.$id,
    status: processed?.status || "pending",
    // Do not claim an auto-approval the stamp check could not confirm.
    auto_approved: warning ? undefined : processed?.auto_approved,
    trust_score: processed?.trust_score ?? trustScore,
    ...(warning ? { warning } : {}),
  };
}

export { shouldAutoApprove };
