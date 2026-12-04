import { test } from "node:test";
import assert from "node:assert/strict";
import { readPhase2Config, normalizeApiUrl, resolveBackend } from "./backends.ts";
import { createPhase2Client, Phase2ApiError } from "./client-core.ts";

test("defaults: every module stays on Appwrite", () => {
  for (const env of [undefined, null, {}, { VITE_RX_BACKEND: "aws" }, { VITE_PHASE2_API_URL: "https://api.example.com" }]) {
    const cfg = readPhase2Config(env as Record<string, unknown>);
    assert.deepEqual(cfg.backends, { rx: "appwrite", profiles: "appwrite", contributions: "appwrite" });
  }
});

test("a module moves to AWS only with switch=aws and a valid https URL", () => {
  const cfg = readPhase2Config({ VITE_PHASE2_API_URL: "https://abc.execute-api.us-east-1.amazonaws.com/", VITE_RX_BACKEND: " AWS ", VITE_PROFILES_BACKEND: "appwrite", VITE_CONTRIBUTIONS_BACKEND: "aws-ish" });
  assert.equal(cfg.apiUrl, "https://abc.execute-api.us-east-1.amazonaws.com");
  assert.deepEqual(cfg.backends, { rx: "aws", profiles: "appwrite", contributions: "appwrite" });
  assert.equal(resolveBackend("aws", null), "appwrite");
});

test("API URL validation", () => {
  assert.equal(normalizeApiUrl("http://evil.example.com"), null);
  assert.equal(normalizeApiUrl("http://localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeApiUrl("https://x.example.com?y=1"), null);
  assert.equal(normalizeApiUrl("not a url"), null);
  assert.equal(normalizeApiUrl(42), null);
});

test("client: bearer JWT, JWT reuse, one retry on 401, error mapping", async () => {
  let jwtCalls = 0;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const responses = [
    { status: 200, body: { data: { ok: 1 } } },
    { status: 200, body: { data: [1, 2] } },
    { status: 401, body: { error: "expired" } },
    { status: 200, body: { data: "after-refresh" } },
    { status: 403, body: { error: "Only the assigned pharmacy can quote this order" } },
  ];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift()!;
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
  }) as unknown as typeof fetch;
  const c = createPhase2Client({ baseUrl: "https://api.example.com", getJwt: async () => `jwt-${++jwtCalls}`, fetchImpl });
  assert.deepEqual(await c.request("/v2/profiles/me"), { ok: 1 });
  assert.deepEqual(await c.request("/v2/rx/prescriptions", { query: { limit: 5, skip: undefined } }), [1, 2]);
  assert.equal(calls[1].url, "https://api.example.com/v2/rx/prescriptions?limit=5");
  assert.equal(jwtCalls, 1, "JWT reused");
  assert.equal(await c.request("/v2/profiles/me", { method: "PUT", body: { display_name: "x" } }), "after-refresh");
  assert.equal(jwtCalls, 2, "401 refreshes the JWT once");
  assert.equal((calls[3].init.headers as Record<string, string>).authorization, "Bearer jwt-2");
  assert.equal(calls[3].init.credentials, "omit");
  await assert.rejects(c.request("/v2/rx/orders/x/quotes", { method: "POST", body: {} }), (e: unknown) => e instanceof Phase2ApiError && e.status === 403 && /assigned pharmacy/.test(e.message));
  await assert.rejects(c.request("/v1/databases"), /must start with \/v2\//);
  const parallel = createPhase2Client({ baseUrl: "https://api.example.com", getJwt: async () => `jwt-${++jwtCalls}`,
    fetchImpl: (async () => ({ ok: true, status: 200, json: async () => ({ data: 1 }) }) as Response) as unknown as typeof fetch });
  const before = jwtCalls;
  await Promise.all([parallel.request("/v2/a"), parallel.request("/v2/b"), parallel.request("/v2/c")]);
  assert.equal(jwtCalls - before, 1, "parallel requests share one createJWT");
  const signedOut = createPhase2Client({ baseUrl: "https://api.example.com", getJwt: async () => undefined, fetchImpl });
  await assert.rejects(signedOut.request("/v2/profiles/me"), (e: unknown) => e instanceof Phase2ApiError && e.status === 401);
});
