/**
 * Pure view rules for what a company page may show from an Appwrite company profile
 * (`industry_company_profiles`) and how the B2B order card should talk about a company
 * that has no verified public profile. No imports, so it runs under
 * `node --experimental-strip-types --test`.
 *
 * Nothing here invents data: an absent, malformed or non-public field is simply omitted.
 * MedS Hub never claims a company is verified unless the profile row says so.
 */

/** "verified": verified + public profile found. "unverified": lookup worked, no such profile. "unknown": lookup failed. */
export type CompanyProfileState = "verified" | "unverified" | "unknown";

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
  website_url?: unknown;
};

export type PublicCompanyContact = {
  address: string;
  email: string;
  phone: string;
  /** Digits (with optional leading +) safe for a tel: link. */
  phoneHref: string;
  whatsapp: string;
  /** Digits only, safe for https://wa.me/<digits>. */
  whatsappDigits: string;
  website: string;
  websiteHost: string;
};

const clean = (value: unknown, max: number): string =>
  String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** Same shape the server accepts before it emails a company (functions/b2b-service/src/access.js). */
export function publicEmail(value: unknown): string {
  const email = clean(value, 1000).toLowerCase();
  if (email.length > 254) return "";
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) ? email : "";
}

/** A phone number only if it looks like one (7-15 digits, digits/space/dash/parentheses, optional +). */
export function publicPhone(value: unknown): { text: string; href: string; digits: string } | null {
  const text = clean(value, 200);
  if (text.length > 32 || !/^\+?[0-9 ()-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return { text, href: `${text.startsWith("+") ? "+" : ""}${digits}`, digits };
}

/** http(s) only, no embedded credentials. Anything else (javascript:, data:, ...) is dropped. */
export function publicWebsite(value: unknown): { href: string; host: string } | null {
  const raw = clean(value, 2000);
  if (!raw || raw.length > 512) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password || !url.hostname.includes(".")) return null;
    return { href: url.toString(), host: url.hostname.replace(/^www\./, "") };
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
  const phone = publicPhone(profile.mobile_phone);
  const wa = publicPhone(profile.whatsapp_same_as_mobile === true ? profile.mobile_phone : profile.whatsapp_phone);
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
    whatsappDigits: wa?.digits ?? "",
    website: site?.href ?? "",
    websiteHost: site?.host ?? "",
  };
  return contact.address || contact.email || contact.phone || contact.whatsapp || contact.website
    ? contact
    : null;
}

export const UNVERIFIED_COMPANY_NOTICE: [string, string] = [
  "This company does not have a verified public profile on MedS Hub yet, so your request goes to the MedS Hub team only. It is not sent to the company automatically. MedS Hub does not sell medicines and takes no payment.",
  "هذه الشركة ليس لها ملف عام موثّق على MedS Hub حتى الآن، لذلك يصل طلبك إلى فريق MedS Hub فقط ولا يُرسل إلى الشركة تلقائياً. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات.",
];

export const UNKNOWN_COMPANY_NOTICE: [string, string] = [
  "We could not check this company's profile status right now. Your request always goes to the MedS Hub team, and it is emailed to the company only if the company has a verified profile. MedS Hub does not sell medicines and takes no payment.",
  "تعذّر التحقق من حالة ملف هذه الشركة الآن. يصل طلبك دائماً إلى فريق MedS Hub، ولا يُرسل إلى الشركة بالبريد إلا إذا كان لها ملف موثّق. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات.",
];

export const ADMIN_ONLY_SUBMIT_LABEL: [string, string] = [
  "Send request to MedS Hub team",
  "إرسال الطلب لفريق MedS Hub",
];

export const ADMIN_ONLY_DONE: [string, string] = [
  "Request saved for the MedS Hub team. It was not sent to the company directly.",
  "تم حفظ الطلب لفريق MedS Hub. لم يُرسل إلى الشركة مباشرة.",
];

export const UNVERIFIED_DONE: [string, string] = [
  "Request saved for the MedS Hub team. It was not sent to the company because the company does not have a verified public profile on MedS Hub yet.",
  "تم حفظ الطلب لفريق MedS Hub. لم يُرسل إلى الشركة لأن الشركة ليس لها ملف عام موثّق على MedS Hub حتى الآن.",
];

export type OrderCardCopy = {
  /** null = keep the card's existing notice (FORWARD_NOTICE). */
  notice: [string, string] | null;
  /** null = keep the card's existing button label. */
  submitLabel: [string, string] | null;
  /** Copy for a saved request the server did NOT email to the company; null = keep existing. */
  savedNotForwarded: [string, string] | null;
};

/** Card copy per profile state. The server decides who is emailed; this only describes it truthfully. */
export function orderCardCopy(state: CompanyProfileState): OrderCardCopy {
  if (state === "verified") return { notice: null, submitLabel: null, savedNotForwarded: null };
  if (state === "unverified") {
    return { notice: UNVERIFIED_COMPANY_NOTICE, submitLabel: ADMIN_ONLY_SUBMIT_LABEL, savedNotForwarded: UNVERIFIED_DONE };
  }
  return { notice: UNKNOWN_COMPANY_NOTICE, submitLabel: ADMIN_ONLY_SUBMIT_LABEL, savedNotForwarded: ADMIN_ONLY_DONE };
}
