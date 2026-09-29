import { quotaSubject } from "./usage.mjs";

const STRIPE_API = "https://api.stripe.com/v1";

function stripeKey() {
  const key = String(process.env.STRIPE_SECRET_KEY || "").trim();
  if (!key) throw Object.assign(new Error("Stripe billing is not configured for MCP upgrades."), { code: -32030 });
  return key;
}

function proPriceId() {
  const id = String(process.env.MCP_PRO_STRIPE_PRICE_ID || "").trim();
  if (!id) throw Object.assign(new Error("MCP_PRO_STRIPE_PRICE_ID is not configured."), { code: -32030 });
  return id;
}

function publicSite() {
  return String(process.env.PUBLIC_SITE_URL || "https://medicinesupport.app").replace(/\/$/, "");
}

export function buildMcpCheckoutForm(subjectKey) {
  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("line_items[0][price]", proPriceId());
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", process.env.MCP_UPGRADE_SUCCESS_URL || `${publicSite()}/account?mcp=upgraded`);
  form.set("cancel_url", process.env.MCP_UPGRADE_CANCEL_URL || `${publicSite()}/account?mcp=upgrade-canceled`);
  form.set("client_reference_id", subjectKey);
  form.set("allow_promotion_codes", "true");
  form.set("metadata[mcp_subject_key]", subjectKey);
  form.set("metadata[subscription_code]", "mcp_pro");
  form.set("subscription_data[metadata][mcp_subject_key]", subjectKey);
  form.set("subscription_data[metadata][subscription_code]", "mcp_pro");
  return form;
}

async function stripePost(path, form) {
  const response = await fetch(`${STRIPE_API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeKey()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: { message: text } }; }
  if (!response.ok) {
    throw Object.assign(
      new Error(data?.error?.message || `Stripe returned HTTP ${response.status}`),
      { code: -32030 },
    );
  }
  return data;
}

function subjectForUser(user) {
  if (!user?.userId) throw Object.assign(new Error("Authentication required for MCP billing."), { code: -32001 });
  return quotaSubject({ userId: user.userId });
}

export async function createMcpUpgradeCheckout(user) {
  const subjectKey = subjectForUser(user);
  const existing = await loadEntitlement(subjectKey);
  const stillActive =
    existing?.plan_code === "pro" &&
    existing?.status === "active" &&
    (!existing.expires_at || Date.parse(existing.expires_at) > Date.now());
  if (stillActive) {
    return {
      plan: "pro",
      already_active: true,
      message: "MCP Pro is already active. Use manage_mcp_subscription to manage billing.",
      expires_at: existing.expires_at || null,
    };
  }
  const session = await stripePost("/checkout/sessions", buildMcpCheckoutForm(subjectKey));
  if (!session?.url) throw Object.assign(new Error("Stripe checkout URL was not returned."), { code: -32030 });
  return {
    plan: "pro",
    checkout_url: session.url,
    checkout_session_id: session.id || null,
    note: "Open checkout_url to upgrade the signed-in Medicine Support Hub MCP allowance.",
  };
}

async function loadEntitlement(subjectKey) {
  const base = String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!base || !key) return null;
  const response = await fetch(
    `${base}/rest/v1/mcp_entitlements?select=plan_code,status,stripe_customer_id,stripe_subscription_id,cancel_at_period_end,expires_at&subject_key=eq.${encodeURIComponent(subjectKey)}&limit=1`,
    {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) return null;
  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] || null : null;
}

export async function createMcpBillingPortal(user) {
  const subjectKey = subjectForUser(user);
  const entitlement = await loadEntitlement(subjectKey);
  if (!entitlement?.stripe_customer_id) {
    return {
      available: false,
      message: "No MCP Stripe customer exists yet. Use upgrade_mcp_plan first.",
    };
  }
  const form = new URLSearchParams();
  form.set("customer", entitlement.stripe_customer_id);
  form.set("return_url", process.env.MCP_PORTAL_RETURN_URL || `${publicSite()}/account?mcp=billing`);
  const session = await stripePost("/billing_portal/sessions", form);
  return {
    available: true,
    portal_url: session.url,
    plan: entitlement.plan_code,
    status: entitlement.status,
    cancel_at_period_end: Boolean(entitlement.cancel_at_period_end),
    expires_at: entitlement.expires_at || null,
  };
}
