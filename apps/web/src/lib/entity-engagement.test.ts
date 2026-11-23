import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveUnsupported } from "./appwrite-unsupported.ts";
import {
  ENTITY_ENGAGEMENT_BACKEND_ENABLED,
  ENTITY_ENGAGEMENT_ENDPOINTS,
  ENTITY_ENGAGEMENT_SURFACE_PAGES,
  isEntityEngagementEndpoint,
  shouldLoadEntityEngagement,
  shouldRenderEntityEngagementPanel,
} from "./entity-engagement.ts";

describe("entity engagement backend availability", () => {
  it("does not call dead Supabase engagement endpoints or render the panel on load", () => {
    assert.equal(ENTITY_ENGAGEMENT_BACKEND_ENABLED, false);
    assert.equal(shouldLoadEntityEngagement(), false);
    assert.equal(shouldRenderEntityEngagementPanel(), false);
    assert.equal(shouldLoadEntityEngagement(false), false);
    assert.equal(shouldRenderEntityEngagementPanel(true), true);
    assert.ok(ENTITY_ENGAGEMENT_SURFACE_PAGES.includes("company"));
    assert.ok(ENTITY_ENGAGEMENT_SURFACE_PAGES.includes("company_subdomain"));
    assert.ok(ENTITY_ENGAGEMENT_SURFACE_PAGES.includes("eva_pharma"));
    assert.ok(ENTITY_ENGAGEMENT_SURFACE_PAGES.includes("generic"));
    assert.ok(ENTITY_ENGAGEMENT_SURFACE_PAGES.includes("disease"));
  });

  it("identifies leftover engagement RPCs and tables, which still fail closed if called", () => {
    assert.equal(isEntityEngagementEndpoint("/rest/v1/rpc/entity_engagement_summary"), true);
    assert.equal(
      isEntityEngagementEndpoint("/rest/v1/public_entity_comments?select=id&entity_type=eq.company"),
      true,
    );
    assert.equal(isEntityEngagementEndpoint("/rest/v1/rpc/search_medicine_encyclopedia_v4"), false);

    const summary = resolveUnsupported("/rest/v1/rpc/entity_engagement_summary", "POST");
    assert.equal(summary.ok, false);
    if (!summary.ok) {
      assert.match(
        summary.error.message,
        /This action is not available yet \(POST \/rest\/v1\/rpc\/entity_engagement_summary\)\. Nothing was saved\./,
      );
    }

    for (const endpoint of ENTITY_ENGAGEMENT_ENDPOINTS) {
      const write = resolveUnsupported(endpoint, "POST");
      assert.equal(write.ok, false, endpoint);
    }
  });
});
