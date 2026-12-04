import { test } from "node:test";
import assert from "node:assert/strict";
import { CognitoError, claimsFromIdToken, confirmReset, confirmSignUp, reasonFor, refresh, signIn, signUp, startReset } from "./cognito-client.ts";

type Call = { target: string; body: Record<string, unknown> };
const mk = (responder: (c: Call) => { status?: number; json: unknown }) => {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    assert.equal(url, "https://cognito-idp.us-east-1.amazonaws.com/");
    const headers = init.headers as Record<string, string>;
    const c = { target: headers["x-amz-target"].split(".").pop()!, body: JSON.parse(String(init.body)) };
    calls.push(c);
    const r = responder(c);
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json };
  }) as unknown as typeof fetch;
  return { cfg: { region: "us-east-1", clientId: "cid", fetchImpl }, calls };
};
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

test("signIn lowercases the email, returns tokens with an expiry", async () => {
  const { cfg, calls } = mk(() => ({ json: { AuthenticationResult: { IdToken: "i", AccessToken: "a", RefreshToken: "r", ExpiresIn: 60 } } }));
  const t = await signIn(cfg, " User@Example.COM ", "pw", 1000);
  assert.deepEqual(t, { idToken: "i", accessToken: "a", refreshToken: "r", expiresAt: 61000 });
  assert.equal(calls[0].target, "InitiateAuth");
  assert.equal((calls[0].body.AuthParameters as Record<string, string>).USERNAME, "user@example.com");
  assert.equal(calls[0].body.AuthFlow, "USER_PASSWORD_AUTH");
});

test("an imported user must reset: error code is surfaced and maps to the reset message", async () => {
  const { cfg } = mk(() => ({ status: 400, json: { __type: "PasswordResetRequiredException", message: "Password reset required for the user" } }));
  await assert.rejects(signIn(cfg, "a@b.c", "x"), (e: unknown) => e instanceof CognitoError && e.code === "PasswordResetRequiredException");
  assert.equal(reasonFor("PasswordResetRequiredException").reset, true);
});

test("namespaced error types are reduced to the code", async () => {
  const { cfg } = mk(() => ({ status: 400, json: { __type: "com.amazonaws.cognito#NotAuthorizedException", message: "x" } }));
  await assert.rejects(signIn(cfg, "a@b.c", "x"), (e: unknown) => (e as CognitoError).code === "NotAuthorizedException");
});

test("reset flow sends the code then the new password", async () => {
  const { cfg, calls } = mk(() => ({ json: {} }));
  await startReset(cfg, "A@B.C");
  await confirmReset(cfg, "A@B.C", " 123456 ", "new-password-1");
  assert.equal(calls[0].target, "ForgotPassword");
  assert.equal(calls[0].body.Username, "a@b.c");
  assert.equal(calls[1].target, "ConfirmForgotPassword");
  assert.equal(calls[1].body.ConfirmationCode, "123456");
  assert.equal(calls[1].body.Password, "new-password-1");
});

test("refresh keeps the existing refresh token when Cognito does not return a new one", async () => {
  const { cfg } = mk(() => ({ json: { AuthenticationResult: { IdToken: "i2", AccessToken: "a2", ExpiresIn: 10 } } }));
  assert.equal((await refresh(cfg, "r1", 0)).refreshToken, "r1");
});

test("a network failure is a typed error, a challenge is not silently accepted", async () => {
  const cfg = { region: "us-east-1", clientId: "c", fetchImpl: (async () => { throw new Error("offline"); }) as unknown as typeof fetch };
  await assert.rejects(signIn(cfg, "a@b.c", "x"), (e: unknown) => (e as CognitoError).code === "NetworkError");
  const { cfg: c2 } = mk(() => ({ json: { ChallengeName: "NEW_PASSWORD_REQUIRED" } }));
  await assert.rejects(signIn(c2, "a@b.c", "x"), (e: unknown) => (e as CognitoError).code === "ChallengeRequired");
});

test("claims: appwrite id wins over sub, bad tokens give null", () => {
  assert.deepEqual(claimsFromIdToken(jwt({ sub: "s", "custom:appwrite_id": "aw1", email: "a@b.c" })), { id: "aw1", email: "a@b.c" });
  assert.deepEqual(claimsFromIdToken(jwt({ sub: "s" })), { id: "s", email: undefined });
  assert.equal(claimsFromIdToken("garbage"), null);
});

test("every reason has Arabic and English text", () => {
  for (const c of ["NotAuthorizedException", "CodeMismatchException", "ExpiredCodeException", "InvalidPasswordException", "LimitExceededException", "NetworkError", "weird"]) {
    const r = reasonFor(c);
    assert.match(r.ar, /[\u0600-\u06FF]/);
    assert.ok(r.en.length > 5);
  }
});

test("signUp reports delivery only when Cognito returns CodeDeliveryDetails", async () => {
  const { cfg, calls } = mk((c) => c.target === "SignUp"
    ? { json: { UserConfirmed: false, CodeDeliveryDetails: { Destination: "a***@b.c", DeliveryMedium: "EMAIL", AttributeName: "email" } } }
    : { json: {} });
  const r = await signUp(cfg, " A@B.C ", "pw");
  assert.deepEqual(r, { userConfirmed: false, delivery: { destination: "a***@b.c", medium: "EMAIL" } });
  assert.equal(calls[0].body.Username, "a@b.c");
  assert.deepEqual(calls[0].body.UserAttributes, [{ Name: "email", Value: "a@b.c" }]);
});

test("signUp with no delivery details is not reported as sent", async () => {
  const { cfg } = mk(() => ({ json: { UserConfirmed: false } }));
  assert.equal((await signUp(cfg, "a@b.c", "pw")).delivery, undefined);
});

test("startReset returns the delivery details and trims the email", async () => {
  const { cfg, calls } = mk(() => ({ json: { CodeDeliveryDetails: { Destination: "a***@b.c", DeliveryMedium: "EMAIL" } } }));
  assert.deepEqual(await startReset(cfg, " A@B.C "), { destination: "a***@b.c", medium: "EMAIL" });
  assert.equal(calls[0].target, "ForgotPassword");
  assert.equal(calls[0].body.Username, "a@b.c");
});

test("confirmReset sends the trimmed code with the new password", async () => {
  const { cfg, calls } = mk(() => ({ json: {} }));
  await confirmReset(cfg, "a@b.c", " 123456 ", "newpassword1");
  assert.equal(calls[0].target, "ConfirmForgotPassword");
  assert.equal(calls[0].body.ConfirmationCode, "123456");
  assert.equal(calls[0].body.Password, "newpassword1");
});

test("confirmSignUp sends the trimmed code", async () => {
  const { cfg, calls } = mk(() => ({ json: {} }));
  await confirmSignUp(cfg, "a@b.c", " 654321 ");
  assert.equal(calls[0].target, "ConfirmSignUp");
  assert.equal(calls[0].body.ConfirmationCode, "654321");
});
