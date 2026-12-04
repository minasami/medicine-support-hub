import { test } from "node:test";
import assert from "node:assert/strict";
import { COGNITO_SESSION_KEY, createAuthSession } from "./session.ts";
import type { AuthBackend } from "../aws-phase2/runtime-config.ts";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const jwt = (c: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(c)).toString("base64url")}.s`;
const tokens = (extra: Record<string, unknown> = {}) => ({ idToken: jwt({ sub: "s1", "custom:appwrite_id": "aw1", email: "a@b.c" }), accessToken: "acc", refreshToken: "ref", expiresAt: 10_000_000, ...extra });
const cognito = (responder: (target: string) => unknown) => ({
  region: "us-east-1",
  clientId: "cid",
  fetchImpl: (async (_u: string, init: RequestInit) => {
    const target = (init.headers as Record<string, string>)["x-amz-target"].split(".").pop()!;
    const r = responder(target) as { status?: number; json: unknown };
    return { ok: (r.status ?? 200) < 400, json: async () => r.json };
  }) as unknown as typeof fetch,
});

test("appwrite: only the Appwrite JWT, Cognito storage ignored", async () => {
  const storage = mem();
  storage.setItem(COGNITO_SESSION_KEY, JSON.stringify(tokens()));
  const s = createAuthSession({ backend: () => "appwrite", storage, cognito: null, appwriteJwt: async () => "appwrite-jwt", now: () => 0 });
  assert.equal(await s.getToken(), "appwrite-jwt");
});

test("both: a Cognito session wins, otherwise the Appwrite JWT", async () => {
  const storage = mem();
  const s = createAuthSession({ backend: () => "both", storage, cognito: null, appwriteJwt: async () => "appwrite-jwt", now: () => 0 });
  assert.equal(await s.getToken(), "appwrite-jwt");
  const t = tokens();
  storage.setItem(COGNITO_SESSION_KEY, JSON.stringify(t));
  assert.equal(await s.getToken(), t.idToken);
});

test("cognito only: signed out means no token, never the Appwrite JWT", async () => {
  let called = 0;
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: null, appwriteJwt: async () => { called++; return "x"; }, now: () => 0 });
  assert.equal(await s.getToken(), undefined);
  assert.equal(called, 0);
});

test("the backend is read on every call, so an SSM flip applies without reload", async () => {
  let b: AuthBackend = "both";
  const storage = mem();
  storage.setItem(COGNITO_SESSION_KEY, JSON.stringify(tokens()));
  const s = createAuthSession({ backend: () => b, storage, cognito: null, appwriteJwt: async () => "aw", now: () => 0 });
  assert.notEqual(await s.getToken(), "aw");
  b = "appwrite";
  assert.equal(await s.getToken(), "aw");
});

test("near expiry the token is refreshed once for parallel callers; a failed refresh signs the Cognito session out", async () => {
  const storage = mem();
  storage.setItem(COGNITO_SESSION_KEY, JSON.stringify(tokens({ expiresAt: 30_000 })));
  let refreshes = 0;
  const cfg = cognito(() => {
    refreshes++;
    return { json: { AuthenticationResult: { IdToken: "new-id", AccessToken: "new-acc", ExpiresIn: 3600 } } };
  });
  const s = createAuthSession({ backend: () => "cognito", storage, cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  const [a, b] = await Promise.all([s.getToken(), s.getToken()]);
  assert.equal(a, "new-id");
  assert.equal(b, "new-id");
  assert.equal(refreshes, 1);
  storage.setItem(COGNITO_SESSION_KEY, JSON.stringify(tokens({ expiresAt: 30_000 })));
  const bad = cognito(() => ({ status: 400, json: { __type: "NotAuthorizedException", message: "revoked" } }));
  const s2 = createAuthSession({ backend: () => "both", storage, cognito: bad, appwriteJwt: async () => "aw", now: () => 0 });
  assert.equal(await s2.getToken(), "aw", "both falls back to Appwrite after a dead Cognito session");
  assert.equal(s2.hasCognitoSession(), false);
});

test("appwrite JWT failure is not fatal", async () => {
  const s = createAuthSession({ backend: () => "appwrite", storage: mem(), cognito: null, appwriteJwt: async () => { throw new Error("blocked"); }, now: () => 0 });
  assert.equal(await s.getToken(), undefined);
});

test("sign in stores the session and returns the owner id; sign out clears it and revokes", async () => {
  const storage = mem();
  const seen: string[] = [];
  const cfg = cognito((t) => {
    seen.push(t);
    return t === "InitiateAuth" ? { json: { AuthenticationResult: { IdToken: tokens().idToken, AccessToken: "acc", RefreshToken: "ref", ExpiresIn: 3600 } } } : { json: {} };
  });
  const s = createAuthSession({ backend: () => "cognito", storage, cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  assert.deepEqual(await s.signInWithCognito("A@B.C", "pw"), { id: "aw1", email: "a@b.c" });
  assert.equal(s.hasCognitoSession(), true);
  assert.deepEqual(s.cognitoUser(), { id: "aw1", email: "a@b.c" });
  await s.signOut();
  assert.equal(s.hasCognitoSession(), false);
  assert.deepEqual(seen, ["InitiateAuth", "GlobalSignOut"]);
});

test("corrupt stored session is ignored", async () => {
  const storage = mem();
  storage.setItem(COGNITO_SESSION_KEY, "{not json");
  const s = createAuthSession({ backend: () => "both", storage, cognito: null, appwriteJwt: async () => "aw", now: () => 0 });
  assert.equal(await s.getToken(), "aw");
  assert.equal(s.cognitoUser(), null);
});

test("cognito sign-up says a confirmation code is needed and where it went", async () => {
  const cfg = cognito((t) => t === "SignUp"
    ? { json: { UserConfirmed: false, CodeDeliveryDetails: { Destination: "a***@b.c", DeliveryMedium: "EMAIL" } } }
    : { json: {} });
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  const r = await s.signUpWithCognito("A@B.C", "pw");
  assert.equal(r.requiresEmailConfirmation, true);
  assert.deepEqual(r.delivery, { destination: "a***@b.c", medium: "EMAIL" });
});

test("cognito sign-up on a pool that confirms the address needs no code", async () => {
  const cfg = cognito(() => ({ json: { UserConfirmed: true } }));
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  assert.deepEqual(await s.signUpWithCognito("a@b.c", "pw"), { requiresEmailConfirmation: false, delivery: undefined });
});

test("reset request returns delivery details, and nothing when Cognito queued no email", async () => {
  const withDetails = cognito(() => ({ json: { CodeDeliveryDetails: { Destination: "a***@b.c", DeliveryMedium: "EMAIL" } } }));
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: withDetails, appwriteJwt: async () => undefined, now: () => 0 });
  assert.deepEqual(await s.requestResetWithCognito("a@b.c"), { destination: "a***@b.c", medium: "EMAIL" });
  const bare = cognito(() => ({ json: {} }));
  const s2 = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: bare, appwriteJwt: async () => undefined, now: () => 0 });
  assert.equal(await s2.requestResetWithCognito("a@b.c"), undefined);
});

test("reset confirmation surfaces the Cognito error code", async () => {
  const cfg = cognito(() => ({ status: 400, json: { __type: "CodeMismatchException", message: "bad" } }));
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  await assert.rejects(s.confirmResetWithCognito("a@b.c", "123456", "newpassword1"), (e: any) => e?.code === "CodeMismatchException");
});

test("without a Cognito config the reset and sign-up calls fail loudly instead of pretending", async () => {
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: null, appwriteJwt: async () => undefined, now: () => 0 });
  await assert.rejects(s.requestResetWithCognito("a@b.c"), /not configured/);
  await assert.rejects(s.signUpWithCognito("a@b.c", "pw"), /not configured/);
  await assert.rejects(s.confirmSignUpWithCognito("a@b.c", "123456"), /not configured/);
});

const hosted = (responder: () => { status?: number; json: unknown }) => ({
  region: "us-east-1",
  clientId: "cid",
  domain: "https://meds.auth.us-east-1.amazoncognito.com",
  fetchImpl: (async () => {
    const r = responder();
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json };
  }) as unknown as typeof fetch,
});

test("hosted sign-in stores the tokens and returns who signed in", async () => {
  const storage = mem();
  const idToken = jwt({ sub: "s1", "custom:appwrite_id": "aw1", email: "a@b.c" });
  const cfg = hosted(() => ({ json: { id_token: idToken, access_token: "acc", refresh_token: "ref", expires_in: 3600 } }));
  const s = createAuthSession({ backend: () => "cognito", storage, cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  assert.deepEqual(await s.completeHostedSignIn(" code ", "https://medicinesupport.app/auth/callback"), { id: "aw1", email: "a@b.c" });
  assert.equal(s.hasCognitoSession(), true);
  assert.equal(await s.getToken(), idToken);
});

test("a failed hosted exchange stores nothing", async () => {
  const storage = mem();
  const cfg = hosted(() => ({ status: 400, json: { error: "invalid_grant" } }));
  const s = createAuthSession({ backend: () => "cognito", storage, cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  await assert.rejects(s.completeHostedSignIn("code", "https://x/auth/callback"), /Token request failed/);
  assert.equal(s.hasCognitoSession(), false);
});

test("changePasswordWithCognito refuses when there is no session", async () => {
  const s = createAuthSession({ backend: () => "cognito", storage: mem(), cognito: cognito(() => ({ json: {} })), appwriteJwt: async () => undefined, now: () => 0 });
  await assert.rejects(s.changePasswordWithCognito("old", "new"), /Not signed in/);
});

test("changePasswordWithCognito uses the stored access token", async () => {
  const storage = mem();
  storage.setItem(COGNITO_SESSION_KEY, JSON.stringify(tokens()));
  const seen: string[] = [];
  const cfg = cognito((t) => {
    seen.push(t);
    return { json: {} };
  });
  const s = createAuthSession({ backend: () => "cognito", storage, cognito: cfg, appwriteJwt: async () => undefined, now: () => 0 });
  await s.changePasswordWithCognito("old", "new");
  assert.deepEqual(seen, ["ChangePassword"]);
});
