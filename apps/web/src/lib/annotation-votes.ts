/**
 * Basic RLAIF voting on `annotations` (3 high-trust users).
 * Vertex MedGemma fine-tune stays deferred in retrainModel.
 */
import { Query } from "appwrite";
import { databases } from "@/lib/appwrite";
import { execRx } from "@/lib/rx-exec";

const DATABASE_ID =
  (typeof import.meta !== "undefined" &&
    (import.meta as ImportMeta & { env?: Record<string, string> }).env
      ?.VITE_APPWRITE_DATABASE_ID) ||
  "medicine_support_hub";
const COL_ANN = "annotations";

export type AnnotationRow = {
  $id: string;
  drug_name?: string;
  label_json?: string;
  votes?: string[];
  status?: string;
  confidence?: number;
  created_at?: string;
  user_id?: string;
};

export async function listPendingAnnotations(limit = 20): Promise<AnnotationRow[]> {
  const res = await databases.listDocuments(DATABASE_ID, COL_ANN, [
    Query.equal("status", "pending"),
    Query.orderDesc("created_at"),
    Query.limit(limit),
  ]);
  return (res.documents || []) as unknown as AnnotationRow[];
}

export async function voteOnAnnotation(
  annotationId: string,
  ballot: "up" | "down",
): Promise<{ votes: string[]; status?: string }> {
  // Annotations are no longer client-writable: votes go through submit-annotation,
  // which verifies the session and reviewer-team membership.
  const doc = await databases.getDocument(DATABASE_ID, COL_ANN, annotationId);
  const data = (await execRx("submit-annotation", {
    annotation_id: annotationId,
    ballot: ballot === "up" ? "approve" : "reject",
    // An approval endorses the AI label as-is; a rejection carries no correction.
    corrected_json: ballot === "up" ? String(doc.label_json || "") : "",
  })) as { success?: boolean; error?: string; status?: string };
  if (!data.success) throw new Error(data.error || "Vote failed");
  const fresh = await databases.getDocument(DATABASE_ID, COL_ANN, annotationId);
  const votes = Array.isArray(fresh.votes) ? fresh.votes.map(String) : [];
  return { votes, status: String(data.status || fresh.status || "pending") };
}
