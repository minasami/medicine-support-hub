/**
 * Company-side screen of the B2B order-request pilot (/company/b2b).
 * Types and labels only; every authorization check is in functions/b2b-service/src/company.js.
 * No imports so it can run under `node --experimental-strip-types --test`.
 */
export type CompanySummary = { company_slug: string; company_name: string };

/** What b2b-service returns to a company team member. No agreed value, commission or admin notes. */
export type CompanyOrderRequest = {
  $id: string;
  $createdAt: string;
  buyer_type: string;
  buyer_name: string;
  buyer_licence: string;
  buyer_phone: string;
  buyer_city: string;
  buyer_verified: boolean;
  product_name: string;
  quantity: number;
  note: string;
  status: string;
  company_acknowledged_at: string | null;
  can_acknowledge: boolean;
};

export type CompanyOrdersResponse = {
  companies: CompanySummary[];
  company: CompanySummary;
  requests: CompanyOrderRequest[];
  next_cursor: string | null;
};

export const COMPANY_INBOX_NOTICE: [string, string] = [
  "These are order requests that licensed pharmacies and distributors sent to your company through MedS Hub. MedS Hub does not sell medicines and takes no payment: contact the buyer directly, check their licence, and handle supply, pricing and invoicing under applicable regulations. Confirming receipt only tells the buyer and MedS Hub that your team has seen the request.",
  "هذه طلبات توريد أرسلتها صيدليات ومخازن مرخّصة إلى شركتك عبر MedS Hub. MedS Hub لا تبيع الأدوية ولا تحصّل أي مدفوعات: تواصل مع المشتري مباشرة، وتحقّق من ترخيصه، وتولَّ التوريد والتسعير والفواتير وفقاً للوائح المعمول بها. تأكيد الاستلام يعني فقط أن فريقك اطّلع على الطلب.",
];

export const BUYER_CHECK_LABELS: Record<"yes" | "no", [string, string]> = {
  yes: ["Licence checked by MedS Hub", "تمت مراجعة الترخيص من MedS Hub"],
  no: ["Licence not yet checked — please verify", "لم تتم مراجعة الترخيص بعد — يرجى التحقق"],
};
