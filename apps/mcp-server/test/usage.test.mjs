import assert from "node:assert/strict";
import test from "node:test";
import {
  appwriteReadUnits,
  currentMcpUsageSubject,
  quotaSubject,
  withMcpUsageContext,
} from "../src/usage.mjs";
import { buildMcpCheckoutForm } from "../src/billing.mjs";

test("quota subjects are stable, scoped, and do not expose raw identifiers", () => {
  const a = quotaSubject({ userId: "user-123" });
  const b = quotaSubject({ userId: "user-123" });
  assert.equal(a, b);
  assert.match(a, /^user:[0-9a-f]{64}$/);
  assert.ok(!a.includes("user-123"));
  assert.match(quotaSubject({ ip: "203.0.113.8" }), /^anon:[0-9a-f]{64}$/);
});

test("Appwrite read units follow rows returned", () => {
  assert.equal(appwriteReadUnits("getDocument", { $id: "x" }), 1);
  assert.equal(appwriteReadUnits("listDocuments", { documents: [{}, {}] }), 2);
  assert.equal(appwriteReadUnits("listDocuments", { documents: [] }), 1);
});

test("MCP Stripe checkout metadata contains only the hashed subject key", () => {
  const previous = process.env.MCP_PRO_STRIPE_PRICE_ID;
  process.env.MCP_PRO_STRIPE_PRICE_ID = "price_test_mcp_pro";
  try {
    const subject = quotaSubject({ userId: "appwrite-user-123" });
    const form = buildMcpCheckoutForm(subject);
    assert.equal(form.get("mode"), "subscription");
    assert.equal(form.get("line_items[0][price]"), "price_test_mcp_pro");
    assert.equal(form.get("metadata[mcp_subject_key]"), subject);
    assert.equal(form.get("subscription_data[metadata][mcp_subject_key]"), subject);
    assert.equal(form.get("metadata[subscription_code]"), "mcp_pro");
    const serialized = form.toString();
    assert.ok(!serialized.includes("appwrite-user-123"));
  } finally {
    if (previous == null) delete process.env.MCP_PRO_STRIPE_PRICE_ID;
    else process.env.MCP_PRO_STRIPE_PRICE_ID = previous;
  }
});

test("request-local MCP usage context carries only the hashed quota subject", async () => {
  const subject = quotaSubject({ userId: "context-user-456" });
  assert.equal(currentMcpUsageSubject(), "");
  await withMcpUsageContext(subject, async () => {
    await Promise.resolve();
    assert.equal(currentMcpUsageSubject(), subject);
    assert.ok(!currentMcpUsageSubject().includes("context-user-456"));
  });
  assert.equal(currentMcpUsageSubject(), "");
});
