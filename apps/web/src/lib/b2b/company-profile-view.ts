/**
 * Pure view rules for what a company page may show from an Appwrite company profile
 * (`industry_company_profiles`) and how the B2B order card should talk about a company
 * that has no verified public profile. No imports, so it runs under
 * `node --experimental-strip-types --test`.
 *
 * Nothing here invents data: an absent, malformed or non-public field is simply omitted.
 * MedS Hub never claims a company is verified unless the profile row says so.
 */

/**
 * "loading": lookup not finished. "verified": verified + public profile found. "unverified": lookup worked,
 * no verified + public profile for that slug. "unknown": lookup failed.
 */
export type CompanyProfileState = "loading" | "verified" | "unverified" | "unknown";

export type CompanyProfileFields = {
  verification_status?: unknown;
  is_public?: unknown;
  full_address?: unknown;
  city?: unknown;
  country?: unknown;
  contact_email?: unknown;
  mobile_phone?: unknown;
  whatsapp_phone?: unknown;
  whatsapp_same_as_mobile?: unknown;
  /** Explicit opt-in to publish phone and WhatsApp on the public company page. Absent/false = hidden. */
  publish_contact_phones?: unknown;
  website_url?: unknown;
};

export type PublicCompanyContact = {
  address: string;
  email: string;
  phone: string;
  /** Digits (with optional leading +) safe for a tel: link. */
  phoneHref: string;
  whatsapp: string;
  /** International digits only (explicit + or 00 prefix), safe for https://wa.me/<digits>; "" = show as plain text. */
  whatsappDigits: string;
  website: string;
  websiteHost: string;
};

const clean = (value: unknown, max: number): string =>
  (typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) ? String(value) : "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/**
 * Stricter than the server's recipient check on purpose: this value goes into a mailto: link, so characters
 * that can add mailto parameters (? & # % / = , ;) are rejected. Unusual (e.g. IDN) addresses are simply not shown.
 */
export function publicEmail(value: unknown): string {
  const email = clean(value, 1000).toLowerCase();
  if (email.length > 254) return "";
  const [local, domain, ...rest] = email.split("@");
  if (rest.length || !local || !domain || local.length > 64) return "";
  if (!/^[a-z0-9._+-]+$/.test(local)) return "";
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return "";
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(domain) ? email : "";
}

/** A phone number only if it looks like one (7-15 digits, digits/space/dash/parentheses, optional +). */
export function publicPhone(value: unknown): { text: string; href: string; digits: string } | null {
  const text = clean(value, 200);
  if (text.length > 32 || !/^\+?[0-9 ()-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return { text, href: `${text.startsWith("+") ? "+" : ""}${digits}`, digits };
}

/** wa.me needs the full international number; a local number (0111...) would open the wrong or no chat. */
function whatsappInternationalDigits(text: string, digits: string): string {
  if (text.startsWith("+")) return digits.startsWith("0") ? "" : digits;
  if (text.startsWith("00") && digits.startsWith("00") && digits.length > 9) {
    const international = digits.slice(2);
    return international.startsWith("0") ? "" : international;
  }
  return "";
}

/** http(s) only, no embedded credentials. Anything else (javascript:, data:, ...) is dropped. */
export function publicWebsite(value: unknown): { href: string; host: string } | null {
  const raw = clean(value, 2000);
  if (!raw || raw.length > 512) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    const hostname = url.hostname.toLowerCase();
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(hostname)) return null;
    const host = hostname.startsWith("www.") && hostname.split(".").length > 2 ? hostname.slice(4) : hostname;
    if (!host.includes(".")) return null;
    return { href: url.toString(), host };
  } catch {
    return null;
  }
}

/**
 * Public contact block for a company page. Returns null unless the profile is BOTH
 * verification_status === "verified" AND is_public === true (the same bar as the server's
 * "company is verified" check, plus the public flag), and null when no field survives validation.
 */
export function toPublicCompanyContact(
  profile: CompanyProfileFields | null | undefined,
): PublicCompanyContact | null {
  if (!profile) return null;
  if (profile.verification_status !== "verified" || profile.is_public !== true) return null;
  const publishPhones = profile.publish_contact_phones === true;
  const phone = publishPhones ? publicPhone(profile.mobile_phone) : null;
  const wa = publishPhones
    ? publicPhone(profile.whatsapp_same_as_mobile === true ? profile.mobile_phone : profile.whatsapp_phone)
    : null;
  const site = publicWebsite(profile.website_url);
  const address =
    clean(profile.full_address, 300) ||
    [clean(profile.city, 80), clean(profile.country, 80)].filter(Boolean).join(", ");
  const contact: PublicCompanyContact = {
    address,
    email: publicEmail(profile.contact_email),
    phone: phone?.text ?? "",
    phoneHref: phone?.href ?? "",
    whatsapp: wa?.text ?? "",
    whatsappDigits: wa ? whatsappInternationalDigits(wa.text, wa.digits) : "",
    website: site?.href ?? "",
    websiteHost: site?.host ?? "",
  };
  return contact.address || contact.email || contact.phone || contact.whatsapp || contact.website
    ? contact
    : null;
}

export const UNVERIFIED_COMPANY_NOTICE: [string, string] = [
  "This company is not yet verified on MedS Hub (pending verification). Your request goes to the MedS Hub team only and is not sent to the company. MedS Hub does not sell medicines and takes no payment.",
  "هذه الشركة غير موثّقة بعد على MedS Hub (بانتظار التوثيق). يصل طلبك إلى فريق MedS Hub فقط ولا يُرسل إلى الشركة. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات.",
];

export const UNKNOWN_COMPANY_NOTICE: [string, string] = [
  "We could not check this company's profile status right now. Your request goes to the MedS Hub team. It is emailed to the company only if the company has a verified public profile with a contact email. MedS Hub does not sell medicines and takes no payment.",
  "تعذّر التحقق من حالة ملف هذه الشركة الآن. يصل طلبك إلى فريق MedS Hub، ولا يُرسل إلى الشركة بالبريد إلا إذا كان لها ملف عام موثّق وبريد تواصل. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات.",
];

export const LOADING_COMPANY_NOTICE: [string, string] = [
  "Your request goes to the MedS Hub team. It is emailed to the company only if the company has a verified public profile with a contact email. MedS Hub does not sell medicines and takes no payment.",
  "يصل طلبك إلى فريق MedS Hub، ولا يُرسل إلى الشركة بالبريد إلا إذا كان لها ملف عام موثّق وبريد تواصل. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات.",
];

export const VERIFIED_NO_EMAIL_NOTICE: [string, string] = [
  "This company's MedS Hub profile does not publish a contact email, so your request may not reach the company directly. The MedS Hub team receives it. MedS Hub does not sell medicines and takes no payment.",
  "ملف هذه الشركة على MedS Hub لا ينشر بريد تواصل، لذلك قد لا يصل طلبك إلى الشركة مباشرة. يصل الطلب إلى فريق MedS Hub. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات.",
];

export const ADMIN_ONLY_SUBMIT_LABEL: [string, string] = [
  "Send request to MedS Hub team",
  "إرسال الطلب لفريق MedS Hub",
];

/** Shown only when the server did NOT email the company; makes no claim about why. */
export const ADMIN_ONLY_DONE: [string, string] = [
  "Request saved for the MedS Hub team. It was not sent to the company directly.",
  "تم حفظ الطلب لفريق MedS Hub. لم يُرسل إلى الشركة مباشرة.",
];

export type OrderCardCopy = {
  /** null = keep the card's existing notice (FORWARD_NOTICE). */
  notice: [string, string] | null;
  /** null = keep the card's existing button label. */
  submitLabel: [string, string] | null;
  /** Copy for a saved request the server did NOT email to the company; null = keep existing. */
  savedNotForwarded: [string, string] | null;
};

/**
 * Card copy per profile state. The server decides who is emailed (verified profile + valid contact email);
 * this only describes that truthfully. `hasPublicEmail` matters only for a verified profile.
 */
export function orderCardCopy(state: CompanyProfileState, hasPublicEmail = false): OrderCardCopy {
  if (state === "verified" && hasPublicEmail) return { notice: null, submitLabel: null, savedNotForwarded: null };
  const notice =
    state === "verified"
      ? VERIFIED_NO_EMAIL_NOTICE
      : state === "unverified"
        ? UNVERIFIED_COMPANY_NOTICE
        : state === "unknown"
          ? UNKNOWN_COMPANY_NOTICE
          : LOADING_COMPANY_NOTICE;
  return { notice, submitLabel: ADMIN_ONLY_SUBMIT_LABEL, savedNotForwarded: ADMIN_ONLY_DONE };
}
