import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearSessionBeforeOAuthSignIn,
  hasGoogleIdentity,
  linkGoogleUrls,
  OAUTH_CONFLICT_MESSAGE,
  readLinkStatus,
  readRecoveryParams,
  recoveryRedirectUrl,
  resetPasswordHref,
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
