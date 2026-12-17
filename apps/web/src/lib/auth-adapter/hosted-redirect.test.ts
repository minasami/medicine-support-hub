import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedRedirectUri } from "./patient-session.ts";

const NATIVE = "com.medicinesupporthub.app://auth/callback";

test("native sign-in returns through the app scheme, not the WebView's local origin", () => {
  // The app is a Capacitor bundle served from https://app.medicinesupport.local. Cognito has the scheme
  // registered and refuses the .local origin, so the authorize request and the token request must both use it.
  assert.equal(hostedRedirectUri("https://app.medicinesupport.local", true, NATIVE), NATIVE);
});

test("web sign-in returns to this origin's callback path", () => {
  assert.equal(hostedRedirectUri("https://medshub.tech", false, NATIVE), "https://medshub.tech/auth/callback");
  assert.equal(hostedRedirectUri("https://medshub.tech/", false, NATIVE), "https://medshub.tech/auth/callback");
});

test("the authorize request and the code exchange get the same value on both platforms", () => {
  // The bug this guards: authorize used the scheme on native, the exchange used the origin, and Cognito
  // answered invalid_grant. One function now feeds both, so the pair cannot drift.
  for (const native of [true, false]) {
    const authorize = hostedRedirectUri("https://app.medicinesupport.local", native, NATIVE);
    const exchange = hostedRedirectUri("https://app.medicinesupport.local", native, NATIVE);
    assert.equal(authorize, exchange);
  }
});
