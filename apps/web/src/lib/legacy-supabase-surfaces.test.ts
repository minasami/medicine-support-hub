import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveUnsupported } from "./appwrite-unsupported.ts";
import {
  ALREADY_WIRED_ENDPOINTS,
  LEGACY_SUPABASE_SURFACES,
  isAlreadyWiredEndpoint,
  isLegacySurfaceEnabled,
  matchLegacySupabaseSurface,
  shouldCallLegacySupabase,
} from "./legacy-supabase-surfaces.ts";

describe("legacy Supabase surfaces", () => {
  it("keeps every leftover surface disabled and does not call those endpoints", () => {
    for (const surface of Object.keys(LEGACY_SUPABASE_SURFACES)) {
      assert.equal(isLegacySurfaceEnabled(surface as keyof typeof LEGACY_SUPABASE_SURFACES), false, surface);
    }
    assert.equal(matchLegacySupabaseSurface("/rest/v1/medicine_company_profiles?company_slug=eq.maran-assa&limit=1"), "companyPublicExtras");
    assert.equal(matchLegacySupabaseSurface("/rest/v1/company_representative_messages"), "companyDistribution");
    assert.equal(matchLegacySupabaseSurface("/rest/v1/rpc/review_professional_job_application"), "publicDirectories");
    assert.equal(matchLegacySupabaseSurface("/rest/v1/medicine_catalog_submissions"), "contributionForms");
    assert.equal(matchLegacySupabaseSurface("/rest/v1/notification_campaigns"), "adminLegacy");
    assert.equal(shouldCallLegacySupabase("/rest/v1/company_representative_messages"), false);
    assert.equal(shouldCallLegacySupabase("/rest/v1/rpc/search_medicine_encyclopedia_v4"), true);
  });

  it("does not treat already-wired catalog and profile paths as leftover, and leftover writes still fail closed", () => {
    for (const endpoint of ALREADY_WIRED_ENDPOINTS) {
      assert.equal(isAlreadyWiredEndpoint(endpoint), true, endpoint);
      assert.equal(matchLegacySupabaseSurface(endpoint), null, endpoint);
    }
    assert.equal(isAlreadyWiredEndpoint("/rest/v1/industry_company_profiles?company_slug=eq.maran-assa"), true);
    assert.equal(isAlreadyWiredEndpoint("/rest/v1/medicine_search_facets_cache_v1?limit=100"), true);

    const post = resolveUnsupported("/rest/v1/company_representative_messages", "POST");
    assert.equal(post.ok, false);
    if (!post.ok) {
      assert.match(post.error.message, /Nothing was saved/);
    }
    const review = resolveUnsupported("/rest/v1/rpc/review_employment_verification", "POST");
    assert.equal(review.ok, false);
  });
});
