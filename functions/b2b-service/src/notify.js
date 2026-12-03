/**
 * Order-request emails through Appwrite Messaging, same REST path as
 * functions/pharmalink-service/src/notify.js `restNotifier`
 * (POST /messaging/messages/email with the function's scoped API key).
 *
 * Recipients use the official `emails[]` field so the admin inbox and company
 * contact can be raw addresses (they are not necessarily Appwrite user ids;
 * pharmalink sends to `users[]` because those recipients already have accounts).
 * `emails[]` and `replyToEmail` are documented on Appwrite Cloud 2.7.2
 * (this project's endpoint reports that version).
 *
 * From-address: createEmail has no per-message `from`. The sender is the enabled
 * Messaging email provider in the Appwrite Console. `B2B_FROM_EMAIL` is still
 * required (same gate as before) and must match that provider's sender
 * (b2b@medicinesupport.app). It is not sent in the API body.
 *
 * Reply-To: createEmail accepts `replyToEmail`. `B2B_REPLY_TO_EMAIL` (fallback
 * `CARE_NETWORK_SUPPORT_EMAIL`) is passed there — same value as the old Resend
 * `reply_to`.
 *
 * A missing endpoint/project/key/from or a provider error returns { sent:false }
 * and never throws, so the saved request is never lost because of email.
 *
 * Fixed EN/AR templates. Buyer-typed text is escaped, single-lined and length-capped.
 * Copy states clearly that MedS Hub does not sell, price or invoice medicines.
 */

import { randomBytes } from "node:crypto";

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

/** Bare address from "Name <email>" or a raw email. Empty if it is not a usable address. */
export function bareEmail(value) {
  const raw = oneLine(value, 254);
  const angled = raw.match(/<([^>]+)>/);
  const candidate = (angled ? angled[1] : raw).trim().toLowerCase();
  // Same shape as companyContact(): local-part @ domain with a dot, no spaces or quotes.
  if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(candidate) || candidate.length > 254) return "";
  return candidate;
}

function messagingMessageId() {
  return `b2b${randomBytes(16).toString("hex")}`.slice(0, 36);
}

export async function sendOrderEmail(env, order, audience, to, fetchImpl = globalThis.fetch) {
  const recipient = bareEmail(to);
  if (!recipient) return { sent: false, reason: "missing_recipient" };
  const endpoint = (String(env.APPWRITE_FUNCTION_API_ENDPOINT || "").trim() || String(env.APPWRITE_ENDPOINT || "").trim()).replace(/\/+$/, "");
  const project = String(env.APPWRITE_FUNCTION_PROJECT_ID || "").trim() || String(env.APPWRITE_PROJECT_ID || "").trim();
  // Prefer the dynamic scoped key (forwarded from x-appwrite-key by main.js) over a static APPWRITE_API_KEY.
  const key = String(env.APPWRITE_FUNCTION_API_KEY || "").trim() || String(env.APPWRITE_API_KEY || "").trim();
  const from = String(env.B2B_FROM_EMAIL || "").trim() || String(env.COMPANY_APPROVAL_FROM_EMAIL || "").trim();
  const replyTo = bareEmail(env.B2B_REPLY_TO_EMAIL || "") || bareEmail(env.CARE_NETWORK_SUPPORT_EMAIL || "");
  // `from` is a configuration gate only — createEmail has no per-message from field.
  if (!endpoint || !project || !key || !from) return { sent: false, reason: "email_not_configured" };
  const siteUrl = String(env.PUBLIC_SITE_URL || SITE).replace(/\/+$/, "");
  const body = {
    messageId: messagingMessageId(),
    subject: orderEmailSubject(order, audience),
    content: orderEmailHtml(order, audience, siteUrl),
    html: true,
    emails: [recipient],
    ...(replyTo ? { replyToEmail: replyTo } : {}),
  };
  try {
    const response = await fetchImpl(`${endpoint}/messaging/messages/email`, {
      method: "POST",
      // Bounded so a slow provider cannot push the function past its 30 s timeout after the request is saved.
      ...(typeof AbortSignal !== "undefined" && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {}),
      headers: {
        "content-type": "application/json",
        "x-appwrite-project": project,
        "x-appwrite-key": key,
      },
      body: JSON.stringify(body),
    });
    return response.ok ? { sent: true } : { sent: false, reason: "email_failed" };
  } catch {
    return { sent: false, reason: "email_failed" };
  }
}

export function adminInbox(env) {
  return oneLine(env.B2B_ADMIN_EMAIL || env.COMPANY_CLAIM_REVIEWER_EMAIL || env.CARE_NETWORK_SUPPORT_EMAIL || "", 254);
}
