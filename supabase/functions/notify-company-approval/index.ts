import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.8";

/**
 * Company claim mail.
 *
 * Callers:
 * - Appwrite `provision-company-workspace` with header `x-company-notify-secret`
 *   (env COMPANY_NOTIFY_SECRET, at least 16 characters). The claim payload is
 *   in the body because claims live in Appwrite, not industry_company_profile_claims.
 * - A Supabase platform admin (legacy) with `{ claim_id }` for a UUID row.
 *
 * Events: `approved` (claimant) and `submitted` (reviewer inbox).
 * If Resend or the from-address is missing, respond 200 { sent: false } so
 * approval is not blocked. Never log secrets.
 */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
  });

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function oneLine(value: unknown, max = 180) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

function safeSlug(value: unknown) {
  const slug = String(value || "").trim().toLowerCase();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : "";
}

function secretsMatch(expected: string, provided: string) {
  if (!expected || expected.length < 16 || expected.length !== provided.length) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i += 1) {
    mismatch |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return mismatch === 0;
}

type ClaimMail = {
  id?: string;
  proposed_company_name?: string;
  work_email?: string;
  company_slug?: string;
  status?: string;
};

function approvalHtml(companyName: string, workspaceUrl: string, companyUrl: string) {
  const name = escapeHtml(companyName);
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;line-height:1.6;color:#17343a"><h1 style="font-size:24px">Company access approved</h1><p>Your representation request for <strong>${name}</strong> has been approved.</p><p>You can now open the company workspace to complete the company profile, publish services, and submit medicine products for governed review.</p><p><a href="${workspaceUrl}" style="display:inline-block;background:#19747e;color:white;text-decoration:none;padding:12px 18px;border-radius:8px">Open company workspace</a></p><p><a href="${companyUrl}">View the public company profile</a></p><hr><p dir="rtl">تمت الموافقة على طلب تمثيل شركة <strong>${name}</strong>. يمكنك الآن فتح مساحة عمل الشركة واستكمال الملف وإرسال المنتجات للمراجعة.</p><p dir="rtl"><a href="${workspaceUrl}">فتح مساحة عمل الشركة</a></p><p dir="rtl"><a href="${companyUrl}">عرض الملف العام للشركة</a></p></div>`;
}

function submittedHtml(companyName: string, workEmail: string, reviewUrl: string) {
  const name = escapeHtml(companyName);
  const email = escapeHtml(workEmail);
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;line-height:1.6;color:#17343a"><h1 style="font-size:24px">New company claim</h1><p><strong>${name}</strong> was submitted by ${email} and is waiting for review.</p><p><a href="${reviewUrl}">Open the industry review queue</a></p><hr><p dir="rtl">طلب توثيق جديد لشركة <strong>${name}</strong> من ${email} بانتظار المراجعة.</p><p dir="rtl"><a href="${reviewUrl}">فتح قائمة المراجعة</a></p></div>`;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("COMPANY_APPROVAL_FROM_EMAIL") || Deno.env.get("CARE_NETWORK_FROM_EMAIL");
  const replyTo = Deno.env.get("CARE_NETWORK_SUPPORT_EMAIL");
  const reviewerInbox = Deno.env.get("COMPANY_CLAIM_REVIEWER_EMAIL") || Deno.env.get("CARE_NETWORK_SUPPORT_EMAIL") || "";
  const notifySecret = Deno.env.get("COMPANY_NOTIFY_SECRET") || "";
  const siteUrl = (Deno.env.get("PUBLIC_SITE_URL") || "https://medicinesupport.app").replace(/\/+$/, "");
  const providedSecret = request.headers.get("x-company-notify-secret") || "";
  const secretOk = secretsMatch(notifySecret, providedSecret);

  let authorized = secretOk;
  if (!authorized && supabaseUrl && publishableKey) {
    const authorization = request.headers.get("Authorization") || "";
    const caller = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userResult } = await caller.auth.getUser();
    if (userResult.user) {
      const { data: allowed, error: permissionError } = await caller.rpc("platform_user_has_permission", {
        target_permission: "industry.review",
        target_organization: null,
      });
      authorized = !permissionError && Boolean(allowed);
    }
  }
  if (!authorized) return json({ error: "Authentication required" }, 401);

  let input: { claim_id?: string; event?: string; claim?: ClaimMail } = {};
  try {
    input = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  let claim: ClaimMail | null = input.claim || null;
  const event = input.event === "submitted" ? "submitted" : "approved";
  if (!claim && input.claim_id && supabaseUrl && serviceRoleKey) {
    const claimId = String(input.claim_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(claimId)) return json({ error: "Invalid claim" }, 400);
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin
      .from("industry_company_profile_claims")
      .select("id,proposed_company_name,work_email,status,company_slug,approval_email_sent_at")
      .eq("id", claimId)
      .single();
    if (error || !data) return json({ error: "Claim not found" }, 404);
    if (data.approval_email_sent_at) return json({ sent: true, alreadySent: true });
    claim = data;
  }
  if (!claim) return json({ error: "Claim payload is required" }, 400);

  const companyName = oneLine(claim.proposed_company_name || "Company");
  const workEmail = oneLine(claim.work_email, 256).toLowerCase();
  if (event === "approved" && claim.status && claim.status !== "approved") {
    return json({ error: "Claim is not approved" }, 409);
  }
  if (!workEmail.includes("@")) return json({ sent: false, reason: "missing_recipient" });
  if (!resendKey || !from) {
    console.error("company claim email skipped: email delivery is not configured");
    return json({ sent: false, reason: "email_not_configured" });
  }

  const slug = safeSlug(claim.company_slug);
  const companyUrl = slug ? `${siteUrl}/companies/${encodeURIComponent(slug)}` : `${siteUrl}/companies`;
  const workspaceUrl = `${siteUrl}/company-workspace`;
  const reviewUrl = `${siteUrl}/admin/industry`;
  const to = event === "submitted" ? reviewerInbox : workEmail;
  if (!to || !to.includes("@")) {
    console.error("company claim email skipped: reviewer inbox is not configured");
    return json({ sent: false, reason: "email_not_configured" });
  }

  const subject = event === "submitted"
    ? oneLine(`New company claim: ${companyName}`)
    : oneLine(`Your ${companyName} company access is approved`);
  const html = event === "submitted"
    ? submittedHtml(companyName, workEmail, reviewUrl)
    : approvalHtml(companyName, workspaceUrl, companyUrl);

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [to],
      ...(replyTo ? { reply_to: replyTo } : {}),
      subject,
      html,
    }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("company claim email was rejected by the provider");
    return json({ sent: false, reason: "email_failed" });
  }

  if (event === "approved" && input.claim_id && supabaseUrl && serviceRoleKey && /^[0-9a-f-]{36}$/i.test(String(input.claim_id))) {
    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    await admin
      .from("industry_company_profile_claims")
      .update({ approval_email_sent_at: new Date().toISOString() })
      .eq("id", input.claim_id)
      .is("approval_email_sent_at", null);
  }

  return json({ sent: true, id: result?.id || null });
});
