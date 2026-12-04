import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIRROR_TTL_SECONDS,
  mirrorFromCognitoUser,
  sessionSource,
  signInRoute,
} from "./patient-session.ts";

test("appwrite: reads the cookie session and never the Cognito store", () => {
  assert.equal(sessionSource("appwrite", false), "appwrite");
  assert.equal(sessionSource("appwrite", true), "appwrite");
});

test("cognito: reads the Cognito store when it has a session, and nothing otherwise", () => {
  assert.equal(sessionSource("cognito", true), "cognito");
  assert.equal(sessionSource("cognito", false), "none");
});

test("both: Cognito first, Appwrite cookie as the fallback", () => {
  assert.equal(sessionSource("both", true), "cognito");
  assert.equal(sessionSource("both", false), "appwrite");
});

test("sign-in: the appwrite default is untouched", () => {
  assert.deepEqual(signInRoute("appwrite"), { cognito: false, appwriteFallback: true });
});

test("sign-in: cognito mode has no Appwrite fallback, both mode does", () => {
  assert.deepEqual(signInRoute("cognito"), { cognito: true, appwriteFallback: false });
  assert.deepEqual(signInRoute("both"), { cognito: true, appwriteFallback: true });
});

test("mirror: carries the Cognito subject and email, no secret, same lifetime as the Appwrite mirror", () => {
  const m = mirrorFromCognitoUser({ id: "sub-1", email: "a@b.c" }, 1_000_000);
  assert.equal(m.access_token, "cognito_sub-1");
  assert.deepEqual(m.user, { id: "sub-1", email: "a@b.c" });
  assert.equal(m.expires_at, 1000 + MIRROR_TTL_SECONDS);
  assert.equal("refresh_token" in m, false);
});

test("mirror: a user with no email still produces a mirror", () => {
  assert.deepEqual(mirrorFromCognitoUser({ id: "sub-2" }, 0).user, { id: "sub-2", email: "" });
});
