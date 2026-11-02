import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveMercorReferralUrl } from "./mercor-referral.ts";

test("hidden when empty", () => {
  assert.equal(resolveMercorReferralUrl(""), null);
  assert.equal(resolveMercorReferralUrl(undefined), null);
  assert.equal(resolveMercorReferralUrl("   "), null);
});

test("shown with valid Mercor URL", () => {
  assert.equal(resolveMercorReferralUrl("https://work.mercor.com/?referralCode=abc"), "https://work.mercor.com/?referralCode=abc");
  assert.ok(resolveMercorReferralUrl("https://mercor.com/r/abc"));
});

test("rejects non-mercor host and non-https", () => {
  assert.equal(resolveMercorReferralUrl("https://evil.com/?u=work.mercor.com"), null);
  assert.equal(resolveMercorReferralUrl("https://mercor.com.evil.io/"), null);
  assert.equal(resolveMercorReferralUrl("http://work.mercor.com/"), null);
  assert.equal(resolveMercorReferralUrl("not a url"), null);
});
