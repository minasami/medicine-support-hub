import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTH_BACKEND_CACHE_KEY,
  STORAGE_CONFIG_CACHE_KEY,
  authOrder,
  currentAuthBackend,
  currentStorageConfig,
  loadAuthBackend,
  parseAuthBackend,
  parseStorageRuntimeConfig,
} from "./runtime-config.ts";
import { resetMode, sessionSource, signInRoute } from "../auth-adapter/patient-session.ts";

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const ok = (body: unknown) => (async () => ({ ok: true, json: async () => body })) as unknown as typeof fetch;

test("parse accepts only the three values", () => {
  assert.equal(parseAuthBackend(" Both "), "both");
  assert.equal(parseAuthBackend("okta"), null);
  assert.equal(parseAuthBackend(undefined), null);
});

test("first-ever load with no cache uses the build default, then the api url interim default, then fails closed", () => {
  assert.equal(currentAuthBackend({ apiUrl: null, buildDefault: "both", storage: mem() }), "both");
  assert.equal(currentAuthBackend({ apiUrl: "https://api.test", buildDefault: undefined, storage: mem() }), "appwrite");
  assert.equal(currentAuthBackend({ apiUrl: null, buildDefault: "typo", storage: null }), "unavailable");
});

test("a successful fetch is cached and returned", async () => {
  const storage = mem();
  const v = await loadAuthBackend({ apiUrl: "https://api.test", buildDefault: "both", storage, fetchImpl: ok({ authBackend: "cognito" }) });
  assert.equal(v, "cognito");
  assert.equal(storage.m.get(AUTH_BACKEND_CACHE_KEY), "cognito");
});

test("config outage falls back to the last cached value, not the build default", async () => {
  const storage = mem({ [AUTH_BACKEND_CACHE_KEY]: "cognito" });
  const down = (async () => { throw new Error("network"); }) as unknown as typeof fetch;
  assert.equal(await loadAuthBackend({ apiUrl: "https://api.test", buildDefault: "both", storage, fetchImpl: down }), "cognito");
  const bad = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
  assert.equal(await loadAuthBackend({ apiUrl: "https://api.test", buildDefault: "both", storage, fetchImpl: bad }), "cognito");
});

test("invalid payloads and a missing API URL never overwrite the cache", async () => {
  const storage = mem({ [AUTH_BACKEND_CACHE_KEY]: "both" });
  assert.equal(await loadAuthBackend({ apiUrl: "https://api.test", buildDefault: "appwrite", storage, fetchImpl: ok({ authBackend: "nope" }) }), "both");
  assert.equal(await loadAuthBackend({ apiUrl: null, buildDefault: "appwrite", storage }), "both");
  assert.equal(storage.m.get(AUTH_BACKEND_CACHE_KEY), "both");
});

test("a hung request times out to the fallback", async () => {
  const hang = ((_u: string, init?: RequestInit) => new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch;
  assert.equal(await loadAuthBackend({ apiUrl: "https://api.test", buildDefault: "both", storage: mem(), fetchImpl: hang, timeoutMs: 20 }), "both");
});

test("both tries Cognito first, then Appwrite", () => {
  assert.deepEqual(authOrder("both"), ["cognito", "appwrite"]);
  assert.deepEqual(authOrder("cognito"), ["cognito"]);
  assert.deepEqual(authOrder("appwrite"), ["appwrite"]);
});

test("storage switch: parsed from the same /config body, invalid keys dropped", () => {
  assert.deepEqual(parseStorageRuntimeConfig(null), {});
  assert.deepEqual(parseStorageRuntimeConfig({ storageBackend: "aws", storageBackendOverrides: " prescription-images=appwrite ", storageApiEndpoint: "https://api.example/v1/" }), {
    storageBackend: "aws",
    storageBackendOverrides: "prescription-images=appwrite",
    storageApiEndpoint: "https://api.example/v1",
  });
  assert.deepEqual(parseStorageRuntimeConfig({ storageBackend: "s3", storageApiEndpoint: "http://insecure" }), {}, "unknown backend and plain http are dropped");
});

test("storage switch: cached value is the synchronous guess, junk in the cache is ignored", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  assert.deepEqual(currentStorageConfig(storage), {}, "nothing cached yet");
  store.set(STORAGE_CONFIG_CACHE_KEY, JSON.stringify({ storageBackend: "aws", storageApiEndpoint: "https://api.example/v1" }));
  assert.deepEqual(currentStorageConfig(storage), { storageBackend: "aws", storageApiEndpoint: "https://api.example/v1" });
  store.set(STORAGE_CONFIG_CACHE_KEY, "not json");
  assert.deepEqual(currentStorageConfig(storage), {});
});

test("no api url and no build default fails closed instead of assuming the old backend", () => {
  assert.equal(currentAuthBackend({ apiUrl: null, buildDefault: undefined, storage: null }), "unavailable");
  assert.equal(currentAuthBackend({ apiUrl: null, buildDefault: "", storage: null }), "unavailable");
  assert.equal(currentAuthBackend({ apiUrl: null, buildDefault: "nonsense", storage: null }), "unavailable");
});

test("an explicit build default wins, with or without an api url", () => {
  assert.equal(currentAuthBackend({ apiUrl: null, buildDefault: "cognito", storage: null }), "cognito");
  assert.equal(currentAuthBackend({ apiUrl: "https://api.example.com", buildDefault: "both", storage: null }), "both");
});

test("an unavailable backend issues no token, has no sign-in route, and offers no Appwrite reset link", () => {
  assert.deepEqual(authOrder("unavailable"), []);
  assert.equal(sessionSource("unavailable", false), "none");
  assert.equal(sessionSource("unavailable", true), "none");
  assert.deepEqual(signInRoute("unavailable"), { cognito: false, appwriteFallback: false });
  assert.equal(resetMode("unavailable"), "code");
});
