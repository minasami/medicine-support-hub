import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DELIVERY_UNAVAILABLE,
  MIRROR_TTL_SECONDS,
  deliverySent,
  deliveryUnavailableError,
  mirrorFromCognitoUser,
  resetMode,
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

test("reset mode: a link on appwrite and both, a code on cognito", () => {
  assert.equal(resetMode("appwrite"), "link");
  assert.equal(resetMode("both"), "link");
  assert.equal(resetMode("cognito"), "code");
});

test("delivery counts only when Cognito named a destination", () => {
  assert.equal(deliverySent({ destination: "a***@b.c", medium: "EMAIL" }), true);
  assert.equal(deliverySent({ medium: "EMAIL" }), true);
  assert.equal(deliverySent({}), false);
  assert.equal(deliverySent(undefined), false);
  assert.equal(deliverySent(null), false);
});

test("the delivery-unavailable error carries a code the screens can check", () => {
  const reset = deliveryUnavailableError("reset");
  assert.equal(reset.code, DELIVERY_UNAVAILABLE);
  assert.equal(reset.name, "DeliveryUnavailableError");
  assert.match(reset.message, /reset code/);
  assert.match(deliveryUnavailableError("signup").message, /confirmation code/);
});
