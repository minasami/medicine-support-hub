import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FALLBACK_OFFICIAL_VERIFICATION_STATUS,
  getFallbackOfficialProfile,
  isVerifiedOfficialStatus,
} from "./company-profile-fallbacks.ts";

describe("company official profile fallbacks", () => {
  it("does not mark SOUL PHARMA or Eva Pharma as verified when no industry profile exists", () => {
    const soul = getFallbackOfficialProfile("soul-pharma");
    const eva = getFallbackOfficialProfile("eva-pharma");
    assert.ok(soul);
    assert.ok(eva);
    assert.equal(soul?.verification_status, "encyclopedia");
    assert.equal(eva?.verification_status, "encyclopedia");
    assert.equal(soul?.verification_status, FALLBACK_OFFICIAL_VERIFICATION_STATUS);
    assert.equal(isVerifiedOfficialStatus(soul?.verification_status), false);
    assert.equal(isVerifiedOfficialStatus(eva?.verification_status), false);
    assert.equal(getFallbackOfficialProfile("maran-assa"), null);
  });

  it("preserves a real verified status only when a verified database profile is supplied", () => {
    assert.equal(isVerifiedOfficialStatus("verified"), true);
    assert.equal(isVerifiedOfficialStatus("encyclopedia"), false);
    assert.equal(isVerifiedOfficialStatus(null), false);
    assert.equal(isVerifiedOfficialStatus(""), false);
  });
});
