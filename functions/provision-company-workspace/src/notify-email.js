/**
 * Company claim email through Resend.
 * RESEND_API_KEY is an Appwrite function variable. A missing key or a provider
 * error returns sent:false and never throws, so approval is not blocked.
 */

const SITE = "https://medicinesupport.app";

function oneLine(value, max = 180) {
  return String(value || "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
}

function escapeHtml(value) {
  return oneLine(value, 500)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function safeSlug(value) {
  const slug = String(value || "").trim().toLowerCase();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? slug : "";
}

function approvalHtml(companyName, workspaceUrl, companyUrl) {
  const name = escapeHtml(companyName);
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;line-height:1.6;color:#17343a"><h1 style="font-size:24px">Company access approved</h1><p>Your representation request for <strong>${name}</strong> has been approved.</p><p>You can now open the company workspace to complete the company profile, publish services, and submit medicine products for governed review.</p><p><a href="${workspaceUrl}" style="display:inline-block;background:#19747e;color:white;text-decoration:none;padding:12px 18px;border-radius:8px">Open company workspace</a></p><p><a href="${companyUrl}">View the public company profile</a></p><hr><p dir="rtl">تمت الموافقة على طلب تمثيل شركة <strong>${name}</strong>. يمكنك الآن فتح مساحة عمل الشركة واستكمال الملف وإرسال المنتجات للمراجعة.</p><p dir="rtl"><a href="${workspaceUrl}">فتح مساحة عمل الشركة</a></p><p dir="rtl"><a href="${companyUrl}">عرض الملف العام للشركة</a></p></div>`;
}

function submittedHtml(companyName, workEmail, reviewUrl) {
  const name = escapeHtml(companyName);
  const email = escapeHtml(workEmail);
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;line-height:1.6;color:#17343a"><h1 style="font-size:24px">New company claim</h1><p><strong>${name}</strong> was submitted by ${email} and is waiting for review.</p><p><a href="${reviewUrl}">Open the industry review queue</a></p><hr><p dir="rtl">طلب توثيق جديد لشركة <strong>${name}</strong> من ${email} بانتظار المراجعة.</p><p dir="rtl"><a href="${reviewUrl}">فتح قائمة المراجعة</a></p></div>`;
}

export async function sendCompanyClaimEmail(env, event, claim, fetchImpl = globalThis.fetch) {
  const resendKey = String(env.RESEND_API_KEY || "");
  const from = String(env.COMPANY_APPROVAL_FROM_EMAIL || env.CARE_NETWORK_FROM_EMAIL || "");
  const replyTo = String(env.CARE_NETWORK_SUPPORT_EMAIL || "");
  const reviewerInbox = String(env.COMPANY_CLAIM_REVIEWER_EMAIL || env.CARE_NETWORK_SUPPORT_EMAIL || "");
  const siteUrl = String(env.PUBLIC_SITE_URL || SITE).replace(/\/+$/, "");
  const kind = event === "submitted" ? "submitted" : "approved";
  const workEmail = oneLine(claim?.work_email, 256).toLowerCase();
  if (kind === "approved" && claim?.status && claim.status !== "approved") {
    return { sent: false, reason: "not_approved" };
  }
  if (!workEmail.includes("@")) return { sent: false, reason: "missing_recipient" };
  if (!resendKey || !from) return { sent: false, reason: "email_not_configured" };
  const to = kind === "submitted" ? reviewerInbox : workEmail;
  if (!to || !to.includes("@")) return { sent: false, reason: "email_not_configured" };

  const companyName = oneLine(claim.proposed_company_name || claim.company_name || "Company");
  const slug = safeSlug(claim.company_slug);
  const companyUrl = slug ? `${siteUrl}/companies/${encodeURIComponent(slug)}` : `${siteUrl}/companies`;
  const workspaceUrl = `${siteUrl}/company-workspace`;
  const reviewUrl = `${siteUrl}/admin/industry`;
  const subject = kind === "submitted"
    ? oneLine(`New company claim: ${companyName}`)
    : oneLine(`Your ${companyName} company access is approved`);
  const html = kind === "submitted"
    ? submittedHtml(companyName, workEmail, reviewUrl)
    : approvalHtml(companyName, workspaceUrl, companyUrl);

  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject,
        html,
      }),
    });
    if (!response.ok) return { sent: false, reason: "email_failed" };
    let payload = {};
    try {
      payload = await response.json();
    } catch {
      payload = {};
    }
    return { sent: true, id: payload?.id || null };
  } catch {
    return { sent: false, reason: "email_failed" };
  }
}
