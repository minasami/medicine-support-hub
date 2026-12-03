/**
 * Order-request emails through Resend (same provider path as provision-company-workspace/notify-email.js).
 * RESEND_API_KEY is an Appwrite function variable. A missing key or provider error returns
 * { sent:false } and never throws, so the saved request is never lost because of email.
 *
 * Fixed EN/AR templates. Buyer-typed text is escaped, single-lined and length-capped.
 * Copy states clearly that MedS Hub does not sell, price or invoice medicines.
 */

const SITE = "https://medicinesupport.app";

export const FORWARD_NOTICE = {
  en: "Medicine Support Hub (MedS Hub) does not sell medicines and takes no payment. This request is forwarded to the company, which handles supply, pricing and invoicing directly with the buyer under applicable regulations, including verifying the buyer's licence.",
  ar: "منصة Medicine Support Hub (MedS Hub) لا تبيع الأدوية ولا تحصّل أي مدفوعات. يتم تحويل هذا الطلب إلى الشركة، وهي التي تتولى التوريد والتسعير والفواتير مباشرة مع المشتري وفقاً للوائح المعمول بها، بما في ذلك التحقق من ترخيص المشتري.",
};

const BUYER_TYPE_LABEL = {
  pharmacy: { en: "Pharmacy", ar: "صيدلية" },
  distributor: { en: "Distributor / warehouse", ar: "موزع / مخزن" },
};

export function oneLine(value, max = 180) {
  // eslint-disable-next-line no-control-regex -- strip C0 controls and DEL so email bodies stay single-line
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function escapeHtml(value) {
  return oneLine(value, 500)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function rows(order) {
  const type = BUYER_TYPE_LABEL[order.buyer_type] || BUYER_TYPE_LABEL.pharmacy;
  const verified = order.buyer_verified
    ? { en: "Licence checked by a MedS Hub admin", ar: "تمت مراجعة الترخيص من مشرف MedS Hub" }
    : { en: "Not yet checked by MedS Hub — please verify the licence", ar: "لم تتم مراجعته بعد — يرجى التحقق من الترخيص" };
  return [
    [{ en: "Request id", ar: "رقم الطلب" }, order.$id],
    [{ en: "Buyer type", ar: "نوع المشتري" }, `${type.en} / ${type.ar}`],
    [{ en: "Buyer", ar: "المشتري" }, order.buyer_name],
    [{ en: "Licence number", ar: "رقم الترخيص" }, order.buyer_licence],
    [{ en: "Licence status", ar: "حالة الترخيص" }, `${verified.en} / ${verified.ar}`],
    [{ en: "Phone", ar: "الهاتف" }, order.buyer_phone],
    [{ en: "City", ar: "المدينة" }, order.buyer_city],
    [{ en: "Company", ar: "الشركة" }, order.company_name || order.company_slug],
    [{ en: "Product", ar: "المنتج" }, order.product_name],
    [{ en: "Quantity (packs)", ar: "الكمية (عبوات)" }, String(order.quantity)],
    [{ en: "Note", ar: "ملاحظة" }, order.note || "—"],
  ];
}

export function orderEmailHtml(order, audience, siteUrl = SITE) {
  const table = rows(order)
    .map(([label, value]) => `<tr><td style="padding:4px 8px;color:#555">${escapeHtml(label.en)} / ${escapeHtml(label.ar)}</td><td style="padding:4px 8px"><bdi>${escapeHtml(value)}</bdi></td></tr>`)
    .join("");
  const heading =
    audience === "admin"
      ? { en: "New B2B order request (pilot)", ar: "طلب توريد جديد (تجربة B2B)" }
      : { en: "New order request from a pharmacy or distributor", ar: "طلب توريد جديد من صيدلية أو مخزن" };
  const link =
    audience === "admin"
      ? `<p><a href="${escapeHtml(`${siteUrl}/admin/b2b`)}">Open the B2B admin table / فتح جدول الإدارة</a></p>`
      : "<p>Please contact the buyer directly using the details above. / يرجى التواصل مع المشتري مباشرة باستخدام البيانات أعلاه.</p>";
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;line-height:1.6;color:#17343a"><h1 style="font-size:20px">${escapeHtml(heading.en)}</h1><h2 dir="rtl" style="font-size:18px">${escapeHtml(heading.ar)}</h2><table style="border-collapse:collapse">${table}</table>${link}<hr><p><small>${escapeHtml(FORWARD_NOTICE.en)}</small></p><p dir="rtl"><small>${escapeHtml(FORWARD_NOTICE.ar)}</small></p></div>`;
}

export function orderEmailSubject(order, audience) {
  const base = audience === "admin" ? "MedS Hub B2B pilot: new order request" : "MedS Hub: new order request";
  return oneLine(`${base} — ${order.product_name} × ${order.quantity}`, 160);
}

export async function sendOrderEmail(env, order, audience, to, fetchImpl = globalThis.fetch) {
  const key = String(env.RESEND_API_KEY || "");
  const from = String(env.B2B_FROM_EMAIL || env.COMPANY_APPROVAL_FROM_EMAIL || "");
  const replyTo = String(env.B2B_REPLY_TO_EMAIL || env.CARE_NETWORK_SUPPORT_EMAIL || "");
  const recipient = oneLine(to, 254).toLowerCase();
  if (!recipient || !recipient.includes("@")) return { sent: false, reason: "missing_recipient" };
  if (!key || !from) return { sent: false, reason: "email_not_configured" };
  const siteUrl = String(env.PUBLIC_SITE_URL || SITE).replace(/\/+$/, "");
  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      // Bounded so a slow provider cannot push the function past its 30 s timeout after the request is saved.
      ...(typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {}),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [recipient],
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject: orderEmailSubject(order, audience),
        html: orderEmailHtml(order, audience, siteUrl),
      }),
    });
    return response.ok ? { sent: true } : { sent: false, reason: "email_failed" };
  } catch {
    return { sent: false, reason: "email_failed" };
  }
}

export function adminInbox(env) {
  return oneLine(env.B2B_ADMIN_EMAIL || env.COMPANY_CLAIM_REVIEWER_EMAIL || env.CARE_NETWORK_SUPPORT_EMAIL || "", 254);
}
