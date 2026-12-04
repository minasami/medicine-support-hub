import test from "node:test";
import assert from "node:assert/strict";
import {
  AWS_HELD_BUCKETS,
  AWS_PUBLIC_BUCKETS,
  awsFileReference,
  contentTypeOf,
  getFileView,
  resolveBackend,
  storageApiBase,
  uploadFile,
  type StorageDeps,
  type StorageEnv,
} from "./storage-adapter.ts";
// @ts-ignore - plain .mjs registry shared with the Lambda; the test pins the client constants to it
import { BUCKETS } from "../../../../infra/aws-storage/lib/registry.mjs";

const API = "https://abc123.execute-api.us-east-1.amazonaws.com";
const AWS_ENV: StorageEnv = { VITE_STORAGE_BACKEND: "aws", VITE_STORAGE_API_ENDPOINT: API };

function makeDeps(env: StorageEnv, responders: Record<string, (init: RequestInit) => Response> = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const appwriteCalls: unknown[][] = [];
  const deps: StorageDeps = {
    env,
    newId: () => "unique-id-1",
    getToken: async () => "jwt-123",
    appwrite: {
      createFile: async (...args: unknown[]) => { appwriteCalls.push(args); return { $id: String(args[1]) }; },
      getFileView: (b: string, f: string) => `https://appwrite.example/v1/storage/buckets/${b}/files/${f}/view`,
    },
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const key = `${init.method} ${new URL(url).pathname}`;
      const r = responders[key] ?? responders[`${init.method} *`];
      if (!r) throw new Error(`unexpected request ${key}`);
      return r(init);
    }) as unknown as typeof fetch,
  };
  return { deps, calls, appwriteCalls };
}
const file = (name = "p.png", type = "image/png", size = 10) => new File([new Uint8Array(size)], name, { type });

test("default is appwrite for every bucket, whatever else is set", () => {
  for (const env of [{}, { VITE_STORAGE_BACKEND: "" }, { VITE_STORAGE_BACKEND: "appwrite" }, { VITE_STORAGE_BACKEND: "s3" }, { VITE_STORAGE_API_ENDPOINT: API }]) {
    for (const b of Object.keys(BUCKETS)) assert.equal(resolveBackend(env, b), "appwrite", JSON.stringify(env) + b);
  }
});

test("global aws moves only buckets that are safe to move", () => {
  assert.equal(resolveBackend(AWS_ENV, "company_product_images"), "aws");
  assert.equal(resolveBackend(AWS_ENV, "company_documents"), "aws");
  assert.equal(resolveBackend(AWS_ENV, "medical_documents"), "appwrite"); // callers store the view URL as a plain link
  assert.equal(resolveBackend(AWS_ENV, "prescription-images"), "appwrite");
  assert.equal(resolveBackend(AWS_ENV, "company_claim_proofs"), "appwrite");
  assert.equal(resolveBackend(AWS_ENV, "pl_licences"), "appwrite");
  assert.equal(resolveBackend({ ...AWS_ENV, VITE_STORAGE_BACKEND: " AWS " }, "company_documents"), "aws");
});

test("per-bucket overrides win both ways; junk entries are ignored", () => {
  const env = { ...AWS_ENV, VITE_STORAGE_BACKEND_OVERRIDES: "prescription-images=AWS, company_documents=appwrite, bad, x=y, =aws" };
  assert.equal(resolveBackend(env, "prescription-images"), "aws");
  assert.equal(resolveBackend(env, "company_documents"), "appwrite");
  assert.equal(resolveBackend(env, "company_product_images"), "aws");
  assert.equal(resolveBackend({ VITE_STORAGE_BACKEND_OVERRIDES: "medical_documents=aws" }, "medical_documents"), "aws");
  assert.equal(resolveBackend({ ...AWS_ENV, VITE_STORAGE_BACKEND_OVERRIDES: "medical_documents=aws" }, "medical_documents"), "aws");
});

test("client constants match the server registry (drift guard)", () => {
  const held = Object.keys(BUCKETS).filter((b) => BUCKETS[b].holdOnAppwrite).sort();
  const pub = Object.keys(BUCKETS).filter((b) => BUCKETS[b].read === "public").sort();
  assert.deepEqual([...AWS_HELD_BUCKETS].sort(), held);
  assert.deepEqual([...AWS_PUBLIC_BUCKETS].sort(), pub);
});

test("appwrite backend: same SDK call as before (3 args without permissions, 4 with)", async () => {
  const { deps, appwriteCalls, calls } = makeDeps({});
  const f = file();
  assert.deepEqual(await uploadFile(deps, "prescription-images", f), { fileId: "unique-id-1", backend: "appwrite" });
  assert.deepEqual(appwriteCalls[0], ["prescription-images", "unique-id-1", f]);
  await uploadFile(deps, "company_claim_proofs", f, ['read("user:u1")']);
  assert.deepEqual(appwriteCalls[1], ["company_claim_proofs", "unique-id-1", f, ['read("user:u1")']]);
  assert.equal(calls.length, 0, "no AWS request when the backend is appwrite");
  assert.equal(await getFileView(deps, "company_product_images", "f1"), "https://appwrite.example/v1/storage/buckets/company_product_images/files/f1/view");
});

test("aws upload: asks the API for a presigned PUT with the user's token, then PUTs the file", async () => {
  const f = file("logo.png", "image/png", 123);
  const { deps, calls, appwriteCalls } = makeDeps(AWS_ENV, {
    "POST /storage/v1/uploads": () => Response.json({ fileId: "srv-id", upload: { method: "PUT", url: "https://bucket.s3.us-east-1.amazonaws.com/company/documents/srv-id?X-Amz-Signature=s", headers: { "content-type": "image/png", "x-amz-meta-owner": "u1" } } }),
    "PUT /company/documents/srv-id": () => new Response(null, { status: 200 }),
  });
  assert.deepEqual(await uploadFile(deps, "company_documents", f), { fileId: "srv-id", backend: "aws" });
  assert.equal(appwriteCalls.length, 0);
  const [init, put] = calls;
  assert.equal(init.url, `${API}/storage/v1/uploads`);
  assert.equal((init.init.headers as Record<string, string>).authorization, "Bearer jwt-123");
  assert.deepEqual(JSON.parse(String(init.init.body)), { bucket: "company_documents", size: 123, contentType: "image/png", extension: "png" });
  assert.ok(!String(init.init.body).includes("logo"), "the file name must not be sent to the API");
  assert.equal(put.init.body, f);
  assert.deepEqual(put.init.headers, { "content-type": "image/png", "x-amz-meta-owner": "u1" });
  assert.equal((put.init.headers as Record<string, string>).authorization, undefined, "the S3 URL must not get the session token");
});

test("aws upload: API and S3 failures surface as errors, never as a fake success", async () => {
  const f = file();
  let { deps } = makeDeps(AWS_ENV, { "POST /storage/v1/uploads": () => Response.json({ message: "file is larger than 2 MB" }, { status: 400 }) });
  await assert.rejects(uploadFile(deps, "company_product_images", f), /larger than 2 MB/);
  ({ deps } = makeDeps(AWS_ENV, { "POST /storage/v1/uploads": () => new Response("<html>", { status: 502 }) }));
  await assert.rejects(uploadFile(deps, "company_product_images", f), /Storage request failed \(502\)/);
  ({ deps } = makeDeps(AWS_ENV, {
    "POST /storage/v1/uploads": () => Response.json({ fileId: "i", upload: { method: "PUT", url: "https://b.s3.amazonaws.com/k", headers: {} } }),
    "PUT /k": () => new Response("denied", { status: 403 }),
  }));
  await assert.rejects(uploadFile(deps, "company_product_images", f), /rejected \(403\)/);
  ({ deps } = makeDeps(AWS_ENV, { "POST /storage/v1/uploads": () => Response.json({ fileId: "i", upload: { method: "PUT", url: "http://insecure/k", headers: {} } }) }));
  await assert.rejects(uploadFile(deps, "company_product_images", f), /unexpected response/);
});

test("aws without an endpoint is an error, not a silent fallback to Appwrite", async () => {
  const { deps, appwriteCalls } = makeDeps({ VITE_STORAGE_BACKEND: "aws" });
  await assert.rejects(uploadFile(deps, "company_product_images", file()), /VITE_STORAGE_API_ENDPOINT/);
  assert.equal(appwriteCalls.length, 0);
  assert.throws(() => storageApiBase({ VITE_STORAGE_API_ENDPOINT: "http://x" }));
  assert.equal(storageApiBase({ VITE_STORAGE_API_ENDPOINT: `${API}///` }), API);
});

test("aws file views: public buckets use the stable redirect, private ones ask for a presigned GET", async () => {
  const { deps, calls } = makeDeps({ ...AWS_ENV, VITE_STORAGE_BACKEND_OVERRIDES: "medical_documents=aws" }, { "GET /storage/v1/files/medical_documents/m1": () => Response.json({ url: "https://bucket.s3.us-east-1.amazonaws.com/docs/medical-documents/m1?X-Amz-Signature=z" }) });
  assert.equal(await getFileView(deps, "company_product_images", "img 1"), `${API}/storage/v1/public/company_product_images/img%201`);
  assert.equal(calls.length, 0);
  assert.match(String(await getFileView(deps, "medical_documents", "m1")), /^https:\/\/bucket\.s3\.us-east-1\.amazonaws\.com\/docs\/medical-documents\/m1\?/);
  assert.equal(awsFileReference(AWS_ENV, "medical_documents", "m1"), `${API}/storage/v1/files/medical_documents/m1`);
  const { deps: d2 } = makeDeps({ ...AWS_ENV, VITE_STORAGE_BACKEND_OVERRIDES: "medical_documents=aws" }, { "GET *": () => Response.json({ url: "http://insecure" }) });
  await assert.rejects(getFileView(d2, "medical_documents", "m1"), /unexpected response/);
});

test("contentTypeOf falls back to the extension when the browser gives no type", () => {
  assert.equal(contentTypeOf({ name: "proof.DOCX", type: "" }), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(contentTypeOf({ name: "scan.pdf", type: "application/octet-stream" }), "application/pdf");
  assert.equal(contentTypeOf({ name: "a.png", type: "Image/PNG; x=y" }), "image/png");
  assert.equal(contentTypeOf({ name: "noext", type: "" }), "");
});
