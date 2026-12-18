import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearSessionBeforeOAuthSignIn,
  hasGoogleIdentity,
  isAllowedSiteOrigin,
  linkGoogleUrls,
  OAUTH_CONFLICT_MESSAGE,
  PRODUCTION_ORIGIN,
  readLinkStatus,
  readRecoveryParams,
  recoveryRedirectUrl,
  resetPasswordHref,
  resolveSiteOrigin,
} from "./oauth-link.ts";

test("sign-in clears an active session first so OAuth is not treated as a link", async () => {
  const calls: string[] = [];
  const acct = { get: async () => ({ $id: "u1" }), deleteSession: async (id: string) => void calls.push(id) };
  assert.equal(await clearSessionBeforeOAuthSignIn(acct), true);
  assert.deepEqual(calls, ["current"]);
});

test("no active session: nothing deleted, never throws", async () => {
  const calls: string[] = [];
  const acct = { get: async () => { throw Object.assign(new Error("guest"), { code: 401 }); }, deleteSession: async (id: string) => void calls.push(id) };
  assert.equal(await clearSessionBeforeOAuthSignIn(acct), false);
  assert.deepEqual(calls, []);
  const failing = { get: async () => ({ $id: "u1" }), deleteSession: async () => { throw new Error("x"); } };
  assert.equal(await clearSessionBeforeOAuthSignIn(failing), false);
});

test("link URLs stay on the site origin and return to Account", () => {
  assert.deepEqual(linkGoogleUrls("https://medicinesupport.app/"), {
    success: "https://medicinesupport.app/account?link=google-ok",
    failure: "https://medicinesupport.app/account?link=google-failed",
  });
  assert.throws(() => linkGoogleUrls("javascript:alert(1)"));
  assert.throws(() => linkGoogleUrls("http://evil.example"));
  assert.equal(recoveryRedirectUrl("https://medicinesupport.app"), "https://medicinesupport.app/reset-password");
});

test("link status is read from a fixed allowlist", () => {
  assert.equal(readLinkStatus("?link=google-ok"), "ok");
  assert.equal(readLinkStatus("?link=google-failed"), "failed");
  assert.equal(readLinkStatus("?link=<script>"), null);
  assert.equal(readLinkStatus(""), null);
});

test("google identity detection", () => {
  assert.equal(hasGoogleIdentity([{ provider: "github" }, { provider: "google" }]), true);
  assert.equal(hasGoogleIdentity([]), false);
  assert.equal(hasGoogleIdentity(null), false);
});

test("conflict message is bilingual and names the exact path", () => {
  assert.match(OAUTH_CONFLICT_MESSAGE[0], /Sign in with your email and password once, then tap Link Google in Account\./);
  assert.match(OAUTH_CONFLICT_MESSAGE[1], /[\u0600-\u06FF]/);
  assert.match(OAUTH_CONFLICT_MESSAGE[1], /ربط Google/);
});

test("reset link is internal and only prefills a valid email", () => {
  assert.equal(resetPasswordHref("a@b.co"), "/reset-password?email=a%40b.co");
  assert.equal(resetPasswordHref("not an email"), "/reset-password");
  assert.equal(resetPasswordHref(undefined), "/reset-password");
});

test("recovery params are validated", () => {
  assert.deepEqual(readRecoveryParams("?userId=6aa2ba04e2e0bc0f1ebc&secret=abcdef0123456789abcd"), { userId: "6aa2ba04e2e0bc0f1ebc", secret: "abcdef0123456789abcd" });
  assert.equal(readRecoveryParams("?userId=x&secret=short"), null);
  assert.equal(readRecoveryParams("?userId=../x&secret=abcdef0123456789abcd"), null);
});

test("origin allowlist is exact-match", () => {
  assert.ok(isAllowedSiteOrigin("https://medicinesupport.app"));
  assert.ok(isAllowedSiteOrigin("https://ms.appwrite.network/"));
  for (const bad of [
    "https://evil.example",
    "https://medicinesupport.app.evil.example",
    "https://evilmedicinesupport.app",
    "http://medicinesupport.app",
    "https://medicinesupport.app/account",
    "https://user@medicinesupport.app",
    "capacitor://localhost",
    "http://localhost:5173",
    "not a url",
  ]) assert.equal(isAllowedSiteOrigin(bad), false, bad);
  assert.ok(isAllowedSiteOrigin("http://localhost:5173", { allowLocalhost: true }));
  assert.equal(isAllowedSiteOrigin("https://localhost", { allowLocalhost: true }), false);
  assert.throws(() => linkGoogleUrls("https://medicinesupport.app.evil.example"));
  assert.throws(() => linkGoogleUrls("http://localhost:5173"));
  assert.equal(linkGoogleUrls("http://localhost:5173", { allowLocalhost: true }).success, "http://localhost:5173/account?link=google-ok");
});

test("recovery URL uses new URL and the allowlist", () => {
  assert.equal(recoveryRedirectUrl("https://ms.appwrite.network/"), "https://ms.appwrite.network/reset-password");
  assert.throws(() => recoveryRedirectUrl("https://evil.example"));
});

test("native always resolves to production origin", () => {
  assert.equal(resolveSiteOrigin({ native: true, configured: "http://localhost", current: "capacitor://localhost", allowLocalhost: true }), PRODUCTION_ORIGIN);
  assert.equal(resolveSiteOrigin({ native: false, configured: "", current: "https://ms.appwrite.network" }), "https://ms.appwrite.network");
  assert.equal(resolveSiteOrigin({ native: false, configured: "https://evil.example", current: "https://evil.example" }), PRODUCTION_ORIGIN);
  assert.equal(resolveSiteOrigin({ native: false, current: "http://localhost:5173" }), PRODUCTION_ORIGIN);
});

test("native builds point at medshub.tech, the primary domain", () => {
  // The app is a bundled Capacitor shell: everything it sends a user out to (OAuth, recovery,
  // external links) resolves through PRODUCTION_ORIGIN, so this is the app's only domain pointer.
  assert.equal(PRODUCTION_ORIGIN, "https://medshub.tech");
  assert.equal(resolveSiteOrigin({ native: true }), "https://medshub.tech");
  assert.equal(resolveSiteOrigin({ native: false }), "https://medshub.tech");
  assert.equal(resolveSiteOrigin({ native: false, current: "https://medshub.tech" }), "https://medshub.tech");
  // The old host keeps working while it still serves the same deployment.
  assert.equal(resolveSiteOrigin({ native: false, current: "https://medicinesupport.app" }), "https://medicinesupport.app");
  // Unknown origins fall back to the primary, never to the request origin.
  assert.equal(resolveSiteOrigin({ native: false, current: "https://evil.example" }), "https://medshub.tech");
});

test("medshub.tech and www are allowlisted; lookalikes are not", () => {
  assert.ok(isAllowedSiteOrigin("https://medshub.tech"));
  assert.ok(isAllowedSiteOrigin("https://www.medshub.tech"));
  for (const bad of [
    "https://medshub.tech.evil.example",
    "https://evilmedshub.tech",
    "http://medshub.tech",
    "https://medshub.tech/account",
    "https://user@medshub.tech",
  ]) {
    assert.ok(!isAllowedSiteOrigin(bad), bad);
  }
  assert.deepEqual(linkGoogleUrls("https://medshub.tech/"), {
    success: "https://medshub.tech/account?link=google-ok",
    failure: "https://medshub.tech/account?link=google-failed",
  });
});
