/**
 * Rx data access, switchable per build between Appwrite (default) and the AWS Phase 2 API (VITE_RX_BACKEND=aws).
 *
 * The "appwrite" branch of every function is the exact call the Rx components made before this file existed, so a
 * default build behaves the same. The "aws" branch calls infra/aws-phase2-api; identity there comes from a verified
 * Appwrite JWT, and ownership / pharmacy membership are enforced server-side (handler checks + Postgres RLS).
 *
 * Switched with VITE_RX_BACKEND=aws: reads, orders, quotes, messages, and prescription creation (the photo goes to S3
 * with a presigned PUT, then POST /v2/rx/prescriptions). Still Appwrite-only: annotations / submit-annotation,
 * and order-chat attachments (no push: the pharmacy order list polls). Those features are not offered on AWS rather than offered and failing.
 */
import { Query } from "appwrite";
import { ID } from "appwrite";
import { account, client, databases, storage } from "@/lib/appwrite";
import { execRx } from "@/lib/rx-exec";
import { backendFor } from "@/lib/aws-phase2/backends";
import { phase2 } from "@/lib/aws-phase2/client";
import {
  DB,
  type OrderDoc,
  type OrderMessageDoc,
  type ParsedMedicine,
  type PharmacyDoc,
  type PrescriptionDoc,
  type PrescriptionItemDoc,
  type QuoteDoc,
} from "./rx-types";

const AWS_POLL_MS = 15000;
const BUCKET = import.meta.env.VITE_APPWRITE_RX_BUCKET || "prescription-images";
const onAws = () => backendFor("rx") === "aws";

/** Creates a prescription from a photo: the file goes to S3 (or Appwrite Storage), then the row is created. */
export async function createPrescriptionFromPhoto(
  file: File,
  opts: { text?: string; ocrSource?: string; reviewerOptIn?: boolean } = {},
): Promise<PrescriptionDoc> {
  if (onAws()) {
    const ct = file.type || "image/jpeg";
    const pre = await phase2().request<{ upload_url: string; image_key: string }>("/v2/rx/uploads/presign", {
      method: "POST",
      body: { content_type: ct },
    });
    // Bounded: a stalled upload must fail loudly instead of leaving the page on "Reading the prescription…".
    const put = await fetch(pre.upload_url, {
      method: "PUT",
      headers: { "content-type": ct },
      body: file,
      signal: AbortSignal.timeout(45000),
    });
    if (!put.ok) throw new Error(`Upload failed (${put.status})`);
    const created = await phase2().request<{ prescription: PrescriptionDoc; items: PrescriptionItemDoc[] }>("/v2/rx/prescriptions", {
      method: "POST",
      body: {
        image_key: pre.image_key,
        text: opts.text,
        ocr_source: opts.ocrSource,
        reviewer_optin: opts.reviewerOptIn === true,
      },
    });
    return created.prescription;
  }
  const uploaded = await storage.createFile(BUCKET, ID.unique(), file);
  // Owner is derived server-side from the session JWT; no user id is sent.
  const data = await execRx<{ prescription_id?: string }>("ocr-prescription-parser", {
    imageId: uploaded.$id,
    text: opts.text || undefined,
    ocr_source: opts.ocrSource,
    reviewer_optin: opts.reviewerOptIn === true,
  });
  if (!data.success || !data.prescription_id) throw new Error(data.error || "Parse failed");
  return { $id: data.prescription_id } as PrescriptionDoc;
}

export async function loadPrescription(id: string): Promise<{ rx: PrescriptionDoc; items: PrescriptionItemDoc[] }> {
  if (onAws()) {
    const r = await phase2().request<{ prescription: PrescriptionDoc; items: PrescriptionItemDoc[] }>(`/v2/rx/prescriptions/${encodeURIComponent(id)}`);
    return { rx: r.prescription, items: r.items };
  }
  const doc = await databases.getDocument(DB, "prescriptions", id);
  const list = await databases.listDocuments(DB, "prescription_items", [
    Query.equal("prescription_id", id),
    Query.limit(50),
  ]);
  return { rx: doc as unknown as PrescriptionDoc, items: list.documents as unknown as PrescriptionItemDoc[] };
}

/**
 * The signed-in patient's own prescriptions, newest first.
 *
 * The Appwrite branch asks Appwrite who the user is and filters on that id: without a session the call throws, and a
 * thrown error is the honest answer — listing every prescription would show one patient another patient's data.
 */
export async function listMyPrescriptions(limit = 25): Promise<PrescriptionDoc[]> {
  if (onAws()) {
    const rows = await phase2().request<PrescriptionDoc[]>("/v2/rx/prescriptions");
    return rows ?? [];
  }
  const me = await account.get();
  const list = await databases.listDocuments(DB, "prescriptions", [
    Query.equal("user_id", me.$id),
    Query.orderDesc("$createdAt"),
    Query.limit(limit),
  ]);
  return list.documents as unknown as PrescriptionDoc[];
}

/**
 * Orders, newest first. scope "user" is the signed-in patient's own orders (same ownership rule as
 * listMyPrescriptions); scope "pharmacy" is the queue of the pharmacies the person works at, which the server answers
 * only for a confirmed member. The Appwrite build has no pharmacy queue, so it answers "none" instead of someone's own list.
 */
export async function listMyOrders(limit = 25, scope: "user" | "pharmacy" = "user"): Promise<OrderDoc[]> {
  if (onAws()) {
    const rows = await phase2().request<OrderDoc[]>("/v2/rx/orders", { query: { scope } });
    return rows ?? [];
  }
  if (scope === "pharmacy") return [];
  const me = await account.get();
  const list = await databases.listDocuments(DB, "orders", [
    Query.equal("user_id", me.$id),
    Query.orderDesc("$createdAt"),
    Query.limit(limit),
  ]);
  return list.documents as unknown as OrderDoc[];
}

export async function savePrescriptionItem(next: PrescriptionItemDoc): Promise<void> {
  const fields = { drug_name: next.drug_name, suggested_dose: next.suggested_dose || "", status: next.status };
  if (onAws()) {
    await phase2().request(`/v2/rx/prescription-items/${encodeURIComponent(next.$id)}`, { method: "PATCH", body: fields });
    return;
  }
  await databases.updateDocument(DB, "prescription_items", next.$id, {
    drug_name: fields.drug_name,
    suggested_dose: fields.suggested_dose,
    user_edited: true,
    status: fields.status,
  });
}

export async function addManualPrescriptionItem(prescriptionId: string): Promise<PrescriptionItemDoc> {
  if (onAws()) {
    return phase2().request<PrescriptionItemDoc>(`/v2/rx/prescriptions/${encodeURIComponent(prescriptionId)}/items`, {
      method: "POST",
      body: { drug_name: "New medicine" },
    });
  }
  const created = await databases.createDocument(DB, "prescription_items", "unique()", {
    prescription_id: prescriptionId,
    drug_name: "New medicine",
    suggested_dose: "",
    frequency: "",
    duration: "",
    confidence: 1,
    user_edited: true,
    status: "manual",
  });
  return created as unknown as PrescriptionItemDoc;
}

export async function removePrescriptionItem(itemId: string): Promise<void> {
  if (onAws()) {
    await phase2().request(`/v2/rx/prescription-items/${encodeURIComponent(itemId)}`, { method: "DELETE" });
    return;
  }
  await databases.deleteDocument(DB, "prescription_items", itemId);
}

export async function listActivePharmacies(): Promise<PharmacyDoc[]> {
  if (onAws()) return phase2().request<PharmacyDoc[]>("/v2/rx/pharmacies", { query: { limit: 100 } });
  const r = await databases.listDocuments(DB, "pharmacies", [Query.equal("is_active", true), Query.limit(100)]);
  return r.documents as unknown as PharmacyDoc[];
}

/** A pharmacy the signed-in person works at. Answers the question the orders page has to ask before it asks it. */
export type MyPharmacy = { $id: string; status: string };

/**
 * The pharmacies this account is a confirmed member of, from the server's own membership table.
 * The Appwrite build has no membership writer, so it answers "none" rather than guessing.
 */
export async function listMyPharmacies(): Promise<MyPharmacy[]> {
  if (onAws()) return phase2().request<MyPharmacy[]>("/v2/rx/pharmacies", { query: { scope: "mine" } });
  return [];
}

type RxResult<T> = T & { success?: boolean; error?: string };

async function awsResult<T>(work: () => Promise<T>): Promise<RxResult<T>> {
  try {
    return { success: true, ...(await work()) } as RxResult<T>;
  } catch (e) {
    return { success: false, error: e instanceof Error ? e.message : String(e) } as RxResult<T>;
  }
}

export async function createRxOrder(payload: {
  prescription_id: string;
  pharmacy_id: string;
  items: Array<{ drug_name: string; dose?: string; confidence?: number }>;
}): Promise<RxResult<{ order_id?: string }>> {
  if (onAws()) {
    return awsResult(async () => {
      const r = await phase2().request<{ order_id: string }>("/v2/rx/orders", { method: "POST", body: payload });
      return { order_id: r.order_id };
    });
  }
  return execRx<{ order_id?: string }>("rx-order-service", { action: "create_order", ...payload });
}

export async function getOrder(orderId: string): Promise<OrderDoc & { my_role?: "user" | "pharmacy" | null }> {
  if (onAws()) return phase2().request(`/v2/rx/orders/${encodeURIComponent(orderId)}`);
  return (await databases.getDocument(DB, "orders", orderId)) as unknown as OrderDoc;
}

export async function setOrderStatus(orderId: string, status: "confirmed" | "cancelled"): Promise<void> {
  if (onAws()) {
    await phase2().request(`/v2/rx/orders/${encodeURIComponent(orderId)}`, { method: "PATCH", body: { status } });
    return;
  }
  await databases.updateDocument(DB, "orders", orderId, { status });
}

export async function getQuote(orderId: string, quoteId: string): Promise<QuoteDoc | null> {
  if (onAws()) {
    const list = await listOrderQuotes(orderId, 20);
    return list.find((q) => q.$id === quoteId) ?? null;
  }
  return (await databases.getDocument(DB, "order_quotes", quoteId)) as unknown as QuoteDoc;
}

export async function listOrderQuotes(orderId: string, limit = 20): Promise<QuoteDoc[]> {
  if (onAws()) return phase2().request<QuoteDoc[]>(`/v2/rx/orders/${encodeURIComponent(orderId)}/quotes`, { query: { limit } });
  const qs = await databases.listDocuments(DB, "order_quotes", [
    Query.equal("order_id", orderId),
    Query.orderDesc("version"),
    Query.limit(limit),
  ]);
  return qs.documents as unknown as QuoteDoc[];
}

export async function submitQuote(payload: {
  order_id: string;
  pharmacy_id: string;
  quoted_items: ParsedMedicine[];
  total_price: number;
  notes: string;
}): Promise<RxResult<Record<string, unknown>>> {
  if (onAws()) {
    const { order_id, ...body } = payload;
    return awsResult(() =>
      phase2().request<Record<string, unknown>>(`/v2/rx/orders/${encodeURIComponent(order_id)}/quotes`, { method: "POST", body }),
    );
  }
  return execRx("pharmacy-update-quote", payload);
}

export async function listOrderMessages(orderId: string): Promise<OrderMessageDoc[]> {
  if (onAws()) return phase2().request<OrderMessageDoc[]>(`/v2/rx/orders/${encodeURIComponent(orderId)}/messages`, { query: { limit: 100 } });
  const list = await databases.listDocuments(DB, "order_messages", [
    Query.equal("order_id", orderId),
    Query.orderAsc("timestamp"),
    Query.limit(100),
  ]);
  return list.documents as unknown as OrderMessageDoc[];
}

export async function sendOrderMessage(orderId: string, message: string, attachments: string[]): Promise<RxResult<Record<string, unknown>>> {
  if (onAws()) {
    return awsResult(() =>
      phase2().request<Record<string, unknown>>(`/v2/rx/orders/${encodeURIComponent(orderId)}/messages`, {
        method: "POST",
        body: attachments.length ? { message, attachments } : { message },
      }),
    );
  }
  return execRx("rx-order-service", { action: "send_message", order_id: orderId, message, attachments });
}

/** Appwrite: realtime document channel. AWS: polling (no realtime service on AWS in this phase). */
export function watchOrder(orderId: string, onChange: (order: OrderDoc) => void): () => void {
  if (onAws()) {
    const timer = setInterval(() => {
      getOrder(orderId).then(onChange).catch(() => undefined);
    }, AWS_POLL_MS);
    return () => clearInterval(timer);
  }
  return client.subscribe(`databases.${DB}.collections.orders.documents.${orderId}`, (ev) => {
    onChange(ev.payload as OrderDoc);
  });
}

export function watchOrderMessages(orderId: string, onMessage: (doc: OrderMessageDoc) => void): () => void {
  if (onAws()) {
    const timer = setInterval(() => {
      listOrderMessages(orderId).then((rows) => rows.forEach(onMessage)).catch(() => undefined);
    }, AWS_POLL_MS);
    return () => clearInterval(timer);
  }
  return client.subscribe(`databases.${DB}.collections.order_messages.documents`, (ev) => {
    const doc = ev.payload as OrderMessageDoc;
    if (doc.order_id === orderId) onMessage(doc);
  });
}

export const rxUsesAws = onAws;
