/**
 * File storage adapter: Appwrite Storage (default) or the AWS presigned-URL API (infra/aws-storage).
 *
 *   VITE_STORAGE_BACKEND            appwrite | aws        (default appwrite; anything else = appwrite)
 *   VITE_STORAGE_BACKEND_OVERRIDES  "bucketId=aws,other=appwrite"  per-bucket choice, wins over the global value
 *   VITE_STORAGE_API_ENDPOINT       https://<api-id>.execute-api.us-east-1.amazonaws.com  (required when a bucket resolves to aws)
 *
 * Held buckets stay on Appwrite under the global `aws` value and only move when named explicitly in
 * VITE_STORAGE_BACKEND_OVERRIDES: buckets that an Appwrite function still reads or rewrites by file id (Rx images, claim proofs,
 * Pharmalink licences), and `medical_documents`, whose callers save the returned view URL in records and open it as a plain link
 * (a private bucket cannot serve that without a token).
 *
 * This file has no imports from "@/..." or "appwrite" so it runs under node:test; see storage-client.ts for the wiring.
 */
export type StorageBackend = "appwrite" | "aws";

export interface StorageEnv {
  VITE_STORAGE_BACKEND?: string;
  VITE_STORAGE_BACKEND_OVERRIDES?: string;
  VITE_STORAGE_API_ENDPOINT?: string;
}

/** Mirrors infra/aws-storage/lib/registry.mjs `holdOnAppwrite` and `read: public` (a test fails when they drift). */
export const AWS_HELD_BUCKETS: ReadonlySet<string> = new Set(["prescription-images", "company_claim_proofs", "pl_licences", "medical_documents"]);
export const AWS_PUBLIC_BUCKETS: ReadonlySet<string> = new Set(["company_documents", "company_product_images"]);

const EXTENSION_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

function parseOverrides(raw: string | undefined): Map<string, StorageBackend> {
  const out = new Map<string, StorageBackend>();
  for (const part of String(raw || "").split(",")) {
    const [bucket, value] = part.split("=").map((s) => s.trim());
    const v = (value || "").toLowerCase();
    if (bucket && (v === "aws" || v === "appwrite")) out.set(bucket, v);
  }
  return out;
}

export function resolveBackend(env: StorageEnv, bucketId: string): StorageBackend {
  const explicit = parseOverrides(env.VITE_STORAGE_BACKEND_OVERRIDES).get(bucketId);
  if (explicit) return explicit;
  if (String(env.VITE_STORAGE_BACKEND || "").trim().toLowerCase() !== "aws") return "appwrite";
  return AWS_HELD_BUCKETS.has(bucketId) ? "appwrite" : "aws";
}

export function storageApiBase(env: StorageEnv): string {
  const base = String(env.VITE_STORAGE_API_ENDPOINT || "").trim().replace(/\/+$/, "");
  if (!base.startsWith("https://")) throw new Error("VITE_STORAGE_API_ENDPOINT must be set to an https URL when the AWS storage backend is on.");
  return base;
}

/** Stable reference to a stored file for the AWS backend. Public buckets: an unauthenticated redirect. Private: needs the caller's token. */
export function awsFileReference(env: StorageEnv, bucketId: string, fileId: string): string {
  const kind = AWS_PUBLIC_BUCKETS.has(bucketId) ? "public" : "files";
  return `${storageApiBase(env)}/storage/v1/${kind}/${encodeURIComponent(bucketId)}/${encodeURIComponent(fileId)}`;
}

export function contentTypeOf(file: { name?: string; type?: string }): string {
  const given = String(file.type || "").split(";")[0].trim().toLowerCase();
  if (given && given !== "application/octet-stream") return given;
  const ext = String(file.name || "").split(".").pop()?.toLowerCase() || "";
  return EXTENSION_TYPES[ext] || given;
}

export interface AppwriteStorageLike {
  createFile(bucketId: string, fileId: string, file: File, permissions?: string[]): Promise<{ $id: string }>;
  getFileView(bucketId: string, fileId: string): unknown;
}

export interface StorageDeps {
  env: StorageEnv;
  appwrite: AppwriteStorageLike;
  newId: () => string;
  /** Session token for the AWS API (Appwrite JWT today; the Cognito token if auth moves). */
  getToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

export class StorageApiError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "StorageApiError";
    this.status = status;
  }
}

async function apiJson<T>(deps: StorageDeps, url: string, init: RequestInit): Promise<T> {
  const f = deps.fetchImpl ?? fetch;
  const token = await deps.getToken();
  const res = await f(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` } });
  if (!res.ok) {
    let message = `Storage request failed (${res.status}).`;
    try { const body = (await res.json()) as { message?: string }; if (body?.message) message = body.message; } catch { /* keep generic */ }
    throw new StorageApiError(message, res.status);
  }
  return (await res.json()) as T;
}

export interface UploadResult {
  fileId: string;
  backend: StorageBackend;
}

/** Appwrite: identical to storage.createFile(bucket, ID.unique(), file[, permissions]). AWS: presigned PUT; `permissions` are ignored (ownership is the signed owner tag). */
export async function uploadFile(deps: StorageDeps, bucketId: string, file: File, permissions?: string[]): Promise<UploadResult> {
  if (resolveBackend(deps.env, bucketId) === "appwrite") {
    const created = permissions
      ? await deps.appwrite.createFile(bucketId, deps.newId(), file, permissions)
      : await deps.appwrite.createFile(bucketId, deps.newId(), file);
    return { fileId: created.$id, backend: "appwrite" };
  }
  const base = storageApiBase(deps.env);
  const contentType = contentTypeOf(file);
  const init = await apiJson<{ fileId: string; upload: { url: string; method: string; headers: Record<string, string> } }>(deps, `${base}/storage/v1/uploads`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    // Only the extension is sent (the server checks it for some buckets); the file name can contain a patient's name.
    body: JSON.stringify({ bucket: bucketId, size: file.size, contentType, extension: String(file.name || "").split(".").pop()?.toLowerCase().slice(0, 10) || "" }),
  });
  if (!init?.fileId || init.upload?.method !== "PUT" || !String(init.upload.url).startsWith("https://")) throw new StorageApiError("Storage service returned an unexpected response.");
  const put = await (deps.fetchImpl ?? fetch)(init.upload.url, { method: "PUT", headers: init.upload.headers, body: file });
  if (!put.ok) throw new StorageApiError(`Upload was rejected (${put.status}).`, put.status);
  return { fileId: init.fileId, backend: "aws" };
}

/**
 * Appwrite: whatever storage.getFileView returns (string, URL or bytes; callers already handle each).
 * AWS: an https URL string (public bucket: stable redirect; private bucket: a 5 minute presigned GET after the ownership check).
 */
export async function getFileView(deps: StorageDeps, bucketId: string, fileId: string): Promise<unknown> {
  if (resolveBackend(deps.env, bucketId) === "appwrite") return Promise.resolve(deps.appwrite.getFileView(bucketId, fileId));
  if (AWS_PUBLIC_BUCKETS.has(bucketId)) return awsFileReference(deps.env, bucketId, fileId);
  const r = await apiJson<{ url: string }>(deps, awsFileReference(deps.env, bucketId, fileId), { method: "GET" });
  if (!String(r?.url).startsWith("https://")) throw new StorageApiError("Storage service returned an unexpected response.");
  return r.url;
}
