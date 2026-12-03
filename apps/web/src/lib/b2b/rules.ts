/**
 * Pure rules for the B2B order-request pilot (mirrors functions/b2b-service/src/access.js).
 * No imports so it can run under `node --experimental-strip-types --test`.
 *
 * MedS Hub does not sell medicines: there is no price, cart, checkout or payment here.
 * `agreed_value_egp` is entered by an admin after the company and buyer agree directly.
 */
export const COMMISSION_RATE = 0.02;
export const ORDER_STATUSES = [
  "new",
  "contacted",
  "agreed",
  "fulfilled",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const BUYER_TYPES = ["pharmacy", "distributor"] as const;
export type BuyerType = (typeof BUYER_TYPES)[number];
export const MAX_QUANTITY = 1_000_000;

export const STATUS_LABELS: Record<OrderStatus, [string, string]> = {
  new: ["New", "جديد"],
  contacted: ["Contacted", "تم التواصل"],
  agreed: ["Agreed", "تم الاتفاق"],
  fulfilled: ["Fulfilled", "تم التوريد"],
  cancelled: ["Cancelled", "ملغي"],
};

export const BUYER_TYPE_LABELS: Record<BuyerType, [string, string]> = {
  pharmacy: ["Pharmacy", "صيدلية"],
  distributor: ["Distributor / warehouse", "موزع / مخزن"],
};

export const FORWARD_NOTICE: [string, string] = [
  "MedS Hub does not sell medicines and takes no payment. Your request is forwarded to the company, which handles supply, pricing and invoicing directly with you under applicable regulations, including checking your licence.",
  "MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات. يتم تحويل طلبك إلى الشركة، وهي التي تتولى التوريد والتسعير والفواتير معك مباشرة وفقاً للوائح المعمول بها، بما في ذلك التحقق من ترخيصك.",
];

/**
 * Privacy contact on the live Privacy Policy. Used in the B2B consent notice.
 * Do not invent a different address here.
 */
export const B2B_PRIVACY_CONTACT_EMAIL = "minasamitawfiksaad@gmail.com";
export const B2B_PRIVACY_PATH = "/privacy";
export const B2B_ACCOUNT_DELETION_PATH = "/account-deletion";

/**
 * Retention period chosen by the owner (2026-12-03). NEEDS LEGAL REVIEW: it has NOT been
 * reviewed by a lawyer and must not be described publicly as legally reviewed. Change the
 * text here (it feeds the order form, the registration page and /privacy), bump
 * B2B_CONSENT_VERSION, and update the pinned hash in rules.test.ts.
 *
 * NOT ENFORCED IN CODE: nothing deletes B2B records automatically after this period yet.
 * Until a purge job exists (owner decision, see docs/b2b-pilot.md), deletion after the period
 * is a manual task.
 */
export const B2B_RETENTION_NEEDS_LEGAL_REVIEW = true;
export const B2B_RETENTION_PERIOD: [string, string] = [
  "12 months after your last request, or 12 months after you registered if you never sent a request",
  "١٢ شهراً بعد آخر طلب لك، أو ١٢ شهراً بعد تسجيلك إذا لم ترسل أي طلب",
];

/**
 * Version of the consent copy below. Stored server-side next to `consented_at`
 * (functions/b2b-service/src/access.js CONSENT_VERSION must match; a test checks it).
 * Bump it whenever the consent text changes; a pinned hash in rules.test.ts forces that.
 */
export const B2B_CONSENT_VERSION = "b2b-consent-2026-12-03";

export const B2B_DATA_USE_TITLE: [string, string] = [
  "How your data is used",
  "كيف تُستخدم بياناتك",
];

export const B2B_DATA_USE_COLLECT: [string, string] = [
  "We collect your business type (pharmacy or distributor/warehouse), business name, licence number, phone number, city, and, with each order request, the product, quantity and any optional note. Your signed-in account is linked to the registration. This data is required to register: if you do not give it, we cannot register you or forward your requests. B2B features are for adults aged 18 or over.",
  "نجمع نوع النشاط (صيدلية أو موزع/مخزن)، واسم النشاط، ورقم الترخيص، ورقم الهاتف، والمدينة، ومع كل طلب توريد: المنتج والكمية وأي ملاحظة اختيارية. ويُربَط التسجيل بحسابك الذي سجّلت الدخول به. هذه البيانات مطلوبة للتسجيل: وإذا لم تقدّمها فلا نستطيع تسجيلك أو تحويل طلباتك. وخصائص B2B للبالغين من سن ١٨ عاماً فأكثر.",
];

export const B2B_DATA_USE_PURPOSE: [string, string] = [
  "We use this to register your business and to forward supply requests to the company you choose, and for MedS Hub administrators to review licences. Your consent covers the registration and the forwarding to the company. We also keep an internal 2% commission ledger; that rests on our contract with the company and on our accounting duty, not on your consent. MedS Hub does not sell medicines, take payment, set prices, or sell your data.",
  "نستخدم هذه البيانات لتسجيل نشاطك ولتحويل طلبات التوريد إلى الشركة التي تختارها، ولتمكين مشرفي MedS Hub من مراجعة التراخيص. وتغطي موافقتك التسجيل والتحويل إلى الشركة. كما نحتفظ بسجل داخلي لعمولة 2%؛ وهذا يستند إلى عقدنا مع الشركة وإلى واجبنا المحاسبي، وليس إلى موافقتك. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات ولا تحدّد الأسعار ولا تبيع بياناتك.",
];

export const B2B_DATA_USE_RECIPIENTS: [string, string] = [
  "MedS Hub administrators receive every registration and request. When you send a request, the company it is addressed to also receives your business type, business name, licence number, phone, city, product, quantity and note (by email if that company is verified). Other companies do not receive it. Our service providers handle the data for us only to store and send it: Appwrite Cloud in Frankfurt, Germany, and Resend (email) in the United States. They do not use it for their own purposes.",
  "يستلم مشرفو MedS Hub كل تسجيل وكل طلب. وعند إرسال طلب، تستلم الشركة المُوجَّه إليها أيضاً نوع النشاط واسم النشاط ورقم الترخيص والهاتف والمدينة والمنتج والكمية والملاحظة (بالبريد الإلكتروني إذا كانت الشركة موثّقة). ولا تستلمها الشركات الأخرى. ويتعامل مقدّمو الخدمة لدينا مع البيانات لحسابنا فقط لتخزينها وإرسالها: Appwrite Cloud في فرانكفورت بألمانيا، وResend (البريد الإلكتروني) في الولايات المتحدة. ولا يستخدمونها لأغراضهم الخاصة.",
];

export const B2B_DATA_USE_RIGHTS: [string, string] = [
  "Registration and forwarding to the company are based on your consent; the commission ledger is based on the company contract and our accounting duty. Egypt's Personal Data Protection Law No. 151 of 2020 gives you the right to know what we hold, get a copy, correct it, request deletion, withdraw consent, and object to processing. You can withdraw consent at any time; then we stop using your data for registration and forwarding, and you can no longer send requests. You can complain to Egypt's Personal Data Protection Center.",
  "يستند التسجيل والتحويل إلى الشركة إلى موافقتك؛ ويستند سجل العمولة إلى عقد الشركة وواجبنا المحاسبي. ويعطيك قانون حماية البيانات الشخصية المصري رقم ١٥١ لسنة ٢٠٢٠ حق معرفة ما نحتفظ به، والحصول على نسخة، وتصحيحه، وطلب حذفه، وسحب الموافقة، والاعتراض على المعالجة. ويمكنك سحب الموافقة في أي وقت؛ وحينها نتوقف عن استخدام بياناتك للتسجيل والتحويل ولا تستطيع إرسال طلبات بعد ذلك. ويحق لك تقديم شكوى إلى مركز حماية البيانات الشخصية في مصر.",
];

export const B2B_DATA_USE_RETENTION: [string, string] = [
  `How long we keep it: ${B2B_RETENTION_PERIOD[0]}. After that we delete these records, except the commission ledger, which we keep for 5 years with your identity removed (this accounting period is still being confirmed against Egyptian tax rules). If you delete your account, we delete your registration and personal details; only a request record with your identity removed (company, product, quantity, status, agreed value and commission, without your name, licence, phone, city and account) is kept for accounting. After a request is forwarded, the company may already have a copy, and our email provider may hold one; withdrawing consent or deleting your account does not erase what they already received.`,
  `مدة الاحتفاظ: ${B2B_RETENTION_PERIOD[1]}. وبعدها نحذف هذه السجلات، فيما عدا سجل العمولة الذي نحتفظ به ٥ سنوات بعد إزالة هويتك (وما زالت مدة المحاسبة هذه قيد التأكيد وفق القواعد الضريبية المصرية). وإذا حذفت حسابك فنحذف تسجيلك وبياناتك الشخصية، ونُبقي فقط سجل طلب بعد إزالة هويتك (الشركة والمنتج والكمية والحالة والقيمة المتفق عليها والعمولة، دون اسمك وترخيصك وهاتفك ومدينتك وحسابك) لأغراض المحاسبة. وبعد تحويل الطلب قد تحتفظ الشركة بنسخة، وقد يحتفظ بها مزوّد البريد لدينا؛ وسحب الموافقة أو حذف حسابك لا يمحو ما استلموه بالفعل.`,
];

export const B2B_DATA_USE_CONTACT: [string, string] = [
  "To exercise these rights, or for privacy questions, email",
  "لممارسة هذه الحقوق أو لأي استفسار عن الخصوصية، راسلنا على",
];

export const B2B_DATA_CONSENT_LABEL: [string, string] = [
  "I am 18 or over. I have read the notice above and I consent to MedS Hub using these business details to register me and to forward my requests to the company I choose, including sharing them with MedS Hub administrators and that company. I understand I can withdraw this consent at any time.",
  "عمري ١٨ عاماً أو أكثر. قرأت التنويه أعلاه وأوافق على أن تستخدم MedS Hub بيانات النشاط هذه لتسجيلي ولتحويل طلباتي إلى الشركة التي أختارها، بما في ذلك مشاركتها مع مشرفي MedS Hub ومع تلك الشركة. وأفهم أنه يمكنني سحب هذه الموافقة في أي وقت.",
];

export const B2B_DATA_CONSENT_REQUIRED: [string, string] = [
  "Please confirm the data-use consent.",
  "يرجى تأكيد الموافقة على استخدام البيانات.",
];

/** 2% commission due; null when no agreed value has been entered. Rounded to piastres. */
export function commissionDue(
  agreedValue: number | null | undefined,
  rate = COMMISSION_RATE,
): number | null {
  if (agreedValue === null || agreedValue === undefined) return null;
  const n = Number(agreedValue);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * rate * 100) / 100;
}

/** Whole number of packs, 1..MAX_QUANTITY. */
export function parseQuantity(value: string): number | null {
  const text = String(value ?? "").trim();
  if (!/^\d{1,7}$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_QUANTITY ? n : null;
}

/** Admin-entered value. "" -> null (clear). Invalid -> undefined. */
export function parseAgreedValueInput(
  value: string,
): number | null | undefined {
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) && n <= 1_000_000_000 ? n : undefined;
}

export function isValidPhone(value: string): boolean {
  const raw = String(value ?? "").trim();
  if (!/^\+?[0-9 -]+$/.test(raw)) return false;
  const digits = raw.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}

export type CsvCell = string | number | boolean | null | undefined;

/**
 * A cell is a spreadsheet-formula risk if, after a leading UTF-8 BOM, optional
 * whitespace, and wrapping quotes/apostrophes, it starts with = + - @ TAB CR LF
 * or the fullwidth forms of = + - @. Leading quotes must be considered because
 * Excel unquotes the field and then may execute the formula.
 */
const FORMULA_START =
  /^[\s\uFEFF"']*(?:[=+\-@\t\r\n]|\uFF1D|\uFF0B|\uFF0D|\uFF20)/;

export function needsCsvInjectionGuard(value: string): boolean {
  return FORMULA_START.test(String(value ?? ""));
}

/**
 * CSV cell escaping with spreadsheet formula-injection protection (OWASP):
 * dangerous text is prefixed with a single quote so Excel / Sheets /
 * LibreOffice treat it as text. Finite numbers are written as numbers.
 * Fields that contain a comma, quote or newline are RFC 4180-quoted.
 */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  let text = String(value);
  if (needsCsvInjectionGuard(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildCsv(headers: string[], rows: CsvCell[][]): string {
  return [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

/** UTF-8 BOM so Excel on Windows opens Arabic columns correctly. */
export const CSV_UTF8_BOM = "\uFEFF";

/** CSV text with a UTF-8 BOM, ready to save as a .csv file. */
export function buildCsvFile(headers: string[], rows: CsvCell[][]): string {
  return CSV_UTF8_BOM + buildCsv(headers, rows);
}

export type AdminOrderRow = {
  $id: string;
  $createdAt: string;
  buyer_type: string;
  buyer_name: string;
  buyer_licence: string;
  buyer_phone: string;
  buyer_city: string;
  buyer_verified: boolean;
  company_slug: string;
  company_name: string;
  company_verified?: boolean;
  product_name: string;
  product_source?: string;
  quantity: number;
  note?: string;
  status: string;
  agreed_value_egp: number | null;
  commission_due_egp?: number | null;
  admin_note?: string;
  email_admin_sent?: boolean;
  email_company_sent?: boolean;
};

/**
 * Default (minimized) CSV columns. Licence number, phone, city and admin notes are
 * omitted: they are personal / potentially personal data and are only added
 * when the admin explicitly opts in (`includePii: true`).
 *
 * Owner decision (2026-12-03): buyer NAME stays in the default export because it is needed to
 * match commission; CITY moves to the opt-in set (it is only useful for follow-up contact, and
 * name + city together narrow a small pharmacy down). Rows of deleted accounts are anonymized
 * server-side (functions/delete-account), so the name column then reads "[deleted buyer]".
 */
export const ORDER_CSV_BASE_HEADERS = [
  "date_utc",
  "request_id",
  "buyer_type",
  "buyer",
  "buyer_licence_checked",
  "company",
  "company_slug",
  "product",
  "quantity_packs",
  "status",
  "agreed_value_egp",
  "commission_2pct_due_egp",
];

/** Opt-in columns. Not in the default file. */
export const ORDER_CSV_PII_HEADERS = [
  "buyer_licence",
  "buyer_phone",
  "buyer_city",
  "admin_note",
];

/** @deprecated Use orderCsvHeaders({ includePii }) — kept as the minimized default. */
export const ORDER_CSV_HEADERS = ORDER_CSV_BASE_HEADERS;

export type CsvExportOptions = { includePii?: boolean };

export function orderCsvHeaders(options: CsvExportOptions = {}): string[] {
  return options.includePii
    ? [...ORDER_CSV_BASE_HEADERS, ...ORDER_CSV_PII_HEADERS]
    : [...ORDER_CSV_BASE_HEADERS];
}

export function orderCsvRows(
  rows: AdminOrderRow[],
  options: CsvExportOptions = {},
): CsvCell[][] {
  return rows.map((row) => {
    const base: CsvCell[] = [
      row.$createdAt,
      row.$id,
      row.buyer_type,
      row.buyer_name,
      row.buyer_verified ? "yes" : "no",
      row.company_name,
      row.company_slug,
      row.product_name,
      row.quantity,
      row.status,
      row.agreed_value_egp ?? null,
      row.agreed_value_egp == null
        ? null
        : (row.commission_due_egp ?? commissionDue(row.agreed_value_egp)),
    ];
    if (!options.includePii) return base;
    return [
      ...base,
      row.buyer_licence,
      row.buyer_phone,
      row.buyer_city,
      row.admin_note || "",
    ];
  });
}

export function orderCsvFile(
  rows: AdminOrderRow[],
  options: CsvExportOptions = {},
): string {
  return buildCsvFile(orderCsvHeaders(options), orderCsvRows(rows, options));
}
