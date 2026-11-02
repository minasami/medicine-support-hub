import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_MERCOR_REFERRAL_URL, getMercorReferralUrl, resolveMercorReferralUrl } from "./mercor-referral.ts";

test("default link shows when env unset", () => {
  assert.equal(DEFAULT_MERCOR_REFERRAL_URL, "https://t.mercor.com/ApSu3");
  assert.equal(getMercorReferralUrl(undefined), "https://t.mercor.com/ApSu3");
  assert.equal(getMercorReferralUrl(""), "https://t.mercor.com/ApSu3");
  assert.equal(getMercorReferralUrl("   "), "https://t.mercor.com/ApSu3");
});

test("valid env override is used", () => {
  assert.equal(getMercorReferralUrl("https://t.mercor.com/WMfx9"), "https://t.mercor.com/WMfx9");
  assert.equal(resolveMercorReferralUrl("https://work.mercor.com/?referralCode=abc"), "https://work.mercor.com/?referralCode=abc");
  assert.ok(resolveMercorReferralUrl("https://mercor.com/r/abc"));
  assert.equal(resolveMercorReferralUrl("https://t.mercor.com/ApSu3"), "https://t.mercor.com/ApSu3");
});

test("rejects look-alike hosts and non-https", () => {
  for (const bad of [
    "https://t.mercor.com.evil.com/ApSu3",
    "https://evilmercor.com/",
    "https://evil.com/?u=work.mercor.com",
    "https://mercor.com.evil.io/",
    "http://t.mercor.com/ApSu3",
    "http://work.mercor.com/",
    "not a url",
  ]) {
    assert.equal(resolveMercorReferralUrl(bad), null, bad);
  }
});

test("explicit invalid env falls back to default", () => {
  assert.equal(getMercorReferralUrl("https://t.mercor.com.evil.com/x"), DEFAULT_MERCOR_REFERRAL_URL);
  assert.equal(getMercorReferralUrl("http://t.mercor.com/ApSu3"), DEFAULT_MERCOR_REFERRAL_URL);
  assert.equal(getMercorReferralUrl("garbage"), DEFAULT_MERCOR_REFERRAL_URL);
});
