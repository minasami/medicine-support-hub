import assert from "node:assert/strict";
import test from "node:test";
import { mcpSubscriptionRow } from "../../api/billing.js";

function subscription(overrides = {}) {
  return {
    id: "sub_mcp_123",
    customer: "cus_mcp_123",
    status: "active",
    cancel_at_period_end: false,
    current_period_end: 1790812800,
    metadata: {
      mcp_subject_key: "user:" + "a".repeat(64),
      subscription_code: "mcp_pro",
    },
    items: { data: [{ price: { id: "price_mcp_pro" } }] },
    ...overrides,
  };
}

test("active Stripe MCP subscription projects to an active Pro entitlement", () => {
  const previous = process.env.MCP_PRO_STRIPE_PRICE_ID;
  process.env.MCP_PRO_STRIPE_PRICE_ID = "price_mcp_pro";
  try {
    const row = mcpSubscriptionRow(subscription());
    assert.equal(row.subject_key, "user:" + "a".repeat(64));
    assert.equal(row.plan_code, "pro");
    assert.equal(row.status, "active");
    assert.equal(row.stripe_customer_id, "cus_mcp_123");
    assert.equal(row.stripe_subscription_id, "sub_mcp_123");
    assert.equal(row.cancel_at_period_end, false);
  } finally {
    if (previous == null) delete process.env.MCP_PRO_STRIPE_PRICE_ID;
    else process.env.MCP_PRO_STRIPE_PRICE_ID = previous;
  }
});

test("canceled or wrong-price subscription cannot retain active MCP Pro", () => {
  const previous = process.env.MCP_PRO_STRIPE_PRICE_ID;
  process.env.MCP_PRO_STRIPE_PRICE_ID = "price_mcp_pro";
  try {
    assert.equal(mcpSubscriptionRow(subscription({ status: "canceled" })).status, "inactive");
    const mismatch = subscription({ items: { data: [{ price: { id: "price_other" } }] } });
    const row = mcpSubscriptionRow(mismatch);
    assert.equal(row.plan_code, "free");
    assert.equal(row.status, "inactive");
    assert.equal(row.notes, "stripe:price_mismatch");
  } finally {
    if (previous == null) delete process.env.MCP_PRO_STRIPE_PRICE_ID;
    else process.env.MCP_PRO_STRIPE_PRICE_ID = previous;
  }
});
