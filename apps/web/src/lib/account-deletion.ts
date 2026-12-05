/**
 * Account deletion: public facts shown on /account-deletion and the client call
 * to the `delete-account` Appwrite Function (functions/delete-account).
 * Keep DELETION_ITEMS in sync with DELETION_PLAN in functions/delete-account/src/deletion.js.
 */

export const APP_NAME = { en: "MedS Hub", ar: "مركز دعم الأدوية" } as const;
export const DEVELOPER_NAME = { en: "Mina Samy Tawfik Saad", ar: "مينا سامي توفيق سعد" } as const;
/**
 * Developer contact already published on the Google Play listing (docs/play-store/LISTING.md).
 * Not privacy@medicinesupport.app: that domain has no MX record today, so mail to it bounces.
 */
export const PRIVACY_EMAIL = "minasamitawfiksaad@gmail.com";
export const ACCOUNT_DELETION_PATH = "/account-deletion";
export const ACCOUNT_DELETION_URL = `https://medicinesupport.app${ACCOUNT_DELETION_PATH}`;
export const DELETE_ACCOUNT_FUNCTION_ID = "delete-account";
export const CONFIRM_WORD = "DELETE";
/** Days we commit to for completing an emailed request. */
export const EMAIL_REQUEST_DAYS = 30;
/** Days residual copies may remain in backups/logs after deletion. */
export const BACKUP_RETENTION_DAYS = 30;

export type Bilingual = { en: string; ar: string };

export const DELETED_ITEMS: Bilingual[] = [
  { en: "Your account: email address, name, password, sign-in sessions and Google sign-in link", ar: "حسابك: البريد الإلكتروني والاسم وكلمة المرور وجلسات الدخول وربط تسجيل الدخول بجوجل" },
  { en: "Prescriptions you uploaded, their images and the medicines read from them", ar: "الروشتات التي رفعتها وصورها والأدوية المستخرجة منها" },
  { en: "Orders you sent to pharmacies, with their quotes, chat messages and your attachments", ar: "الطلبات التي أرسلتها للصيدليات مع عروض الأسعار ورسائل المحادثة ومرفقاتك" },
  { en: "Price alerts and saved medicines", ar: "تنبيهات الأسعار والأدوية المحفوظة" },
  { en: "Push notification tokens for your devices", ar: "رموز الإشعارات الخاصة بأجهزتك" },
  { en: "Your profile, trust score and role or permission grants", ar: "ملفك الشخصي ودرجة الثقة والأدوار والصلاحيات الممنوحة لك" },
  { en: "Medicine support requests you submitted", ar: "طلبات الدعم الدوائي التي قدمتها" },
  { en: "Company claims and company team memberships", ar: "طلبات توثيق الشركات وعضويات فرق الشركات" },
  { en: "Catalog suggestions that were not yet applied", ar: "اقتراحات تعديل الدليل التي لم تُطبق بعد" },
];

export const RETAINED_ITEMS: Bilingual[] = [
  { en: "Catalog corrections that were already approved stay in the public medicine catalog, with your user ID removed", ar: "تصحيحات الدليل المعتمدة تبقى في دليل الأدوية العام بعد إزالة معرّف المستخدم الخاص بك" },
  { en: "Search history stays only as statistics with your user ID removed", ar: "سجل البحث يبقى فقط كإحصاءات بعد إزالة معرّف المستخدم الخاص بك" },
  { en: "Messages you sent in another person's order (for example as a pharmacist) stay in that order so the other person keeps their records, with your user ID replaced", ar: "الرسائل التي أرسلتها في طلب شخص آخر (مثلاً كصيدلي) تبقى في ذلك الطلب حفاظاً على سجلاته، مع استبدال معرّف المستخدم الخاص بك" },
  { en: "Public pharmacy listings and organization donation or stock records stay, unlinked from your account", ar: "قوائم الصيدليات العامة وسجلات التبرعات أو المخزون الخاصة بالمؤسسات تبقى بعد فصلها عن حسابك" },
];

/** Shown on /account-deletion only while the B2B pilot flag is on (see pages/account-deletion.tsx). */
export const B2B_DELETED_ITEMS: Bilingual[] = [
  { en: "B2B pilot registration: business name, licence number, phone, city and your data-use consent record", ar: "تسجيل تجربة B2B: اسم النشاط ورقم الترخيص والهاتف والمدينة وسجل موافقتك على استخدام البيانات" },
];

export const B2B_RETAINED_ITEMS: Bilingual[] = [
  { en: "B2B pilot order requests stay for accounting with your identity removed (name, licence, phone, city, account and note); the company, product, quantity, status, agreed value and commission remain, and the commission ledger is kept for 5 years [accounting period to be confirmed]. A company that already received a request keeps its own copy", ar: "طلبات التوريد في تجربة B2B تبقى لأغراض المحاسبة بعد إزالة هويتك (اسمك وترخيصك وهاتفك ومدينتك وحسابك وملاحظتك)؛ وتبقى الشركة والمنتج والكمية والحالة والقيمة المتفق عليها والعمولة، ويُحفظ سجل العمولة ٥ سنوات [مدة المحاسبة قيد التأكيد]. والشركة التي استلمت الطلب بالفعل تحتفظ بنسختها" },
];

export function retentionText(): Bilingual {
  return {
    en: `Deletion from our live systems happens immediately when you use the in-app button, and within ${EMAIL_REQUEST_DAYS} days of verifying an emailed request. Copies in backups and security logs are removed within ${BACKUP_RETENTION_DAYS} days. Copies we already sent to a company or a pharmacy, or that our email provider holds, are outside our control and are not erased by deleting your account.`,
    ar: `يتم الحذف من أنظمتنا الحية فوراً عند استخدام زر الحذف داخل التطبيق، وخلال ${EMAIL_REQUEST_DAYS} يوماً من التحقق من الطلب المرسل بالبريد الإلكتروني. وتُزال النسخ الموجودة في النسخ الاحتياطية وسجلات الأمان خلال ${BACKUP_RETENTION_DAYS} يوماً. أما النسخ التي أرسلناها بالفعل إلى شركة أو صيدلية، أو التي يحتفظ بها مزوّد البريد لدينا، فهي خارج سيطرتنا ولا يمحوها حذف حسابك.`,
  };
}

/** mailto: link for the no-sign-in request path. Only what the user typed is included. */
export function deletionRequestMailto(input: { email: string; name?: string; details?: string }): string {
  const subject = "Account deletion request — MedS Hub";
  const body = [
    "Please delete my MedS Hub account and associated data.",
    "",
    `Account email: ${input.email.trim()}`,
    input.name?.trim() ? `Name: ${input.name.trim()}` : "",
    input.details?.trim() ? `Details: ${input.details.trim()}` : "",
    "",
    "I understand you may contact me at the account email to verify this request.",
  ].filter((line, i, all) => line !== "" || (all[i - 1] ?? "") !== "").join("\n");
  return `mailto:${PRIVACY_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export type DeletionOutcome = { ok: true } | { ok: false; status: number; message: string };

type ExecutionLike = { responseStatusCode?: number; responseBody?: string };
export type DeletionClient = {
  createJWT: () => Promise<{ jwt: string }>;
  createExecution: (functionId: string, body: string) => Promise<ExecutionLike>;
};

/**
 * Ask the server to delete the signed-in caller. The function identifies the caller
 * only from the session JWT; no user id is ever sent.
 */
export async function requestAccountDeletion(client: DeletionClient, confirm: string): Promise<DeletionOutcome> {
  if (confirm.trim() !== CONFIRM_WORD) {
    return { ok: false, status: 400, message: `Type ${CONFIRM_WORD} to confirm.` };
  }
  let jwt: string;
  try {
    jwt = (await client.createJWT()).jwt;
  } catch {
    return { ok: false, status: 401, message: "Please sign in again, then retry." };
  }
  let execution: ExecutionLike;
  try {
    execution = await client.createExecution(
      DELETE_ACCOUNT_FUNCTION_ID,
      JSON.stringify({ confirm: CONFIRM_WORD, jwt }),
    );
  } catch (err) {
    return { ok: false, status: 503, message: err instanceof Error ? err.message : "Deletion service unavailable." };
  }
  const status = Number(execution.responseStatusCode || 0);
  let parsed: { deleted?: boolean; error?: string } = {};
  try {
    parsed = JSON.parse(execution.responseBody || "{}");
  } catch {
    /* non-JSON error body */
  }
  if (status === 200 && parsed.deleted === true) return { ok: true };
  return { ok: false, status: status || 500, message: parsed.error || "Deletion did not complete." };
}

export type AwsDeletionRequest = (path: string, init: { method: "DELETE"; body: { confirm: string } }) => Promise<unknown>;

/**
 * Same contract on the AWS API, in two steps that must both finish:
 *  1. DELETE /v2/account removes the caller's images and data and answers deleted:true only when every step succeeded.
 *  2. The sign-in (Cognito user) is then deleted with the user's own token, from the browser.
 * Success is reported only when both steps succeeded. A failure names the step; both steps can be repeated.
 */
export async function requestAwsAccountDeletion(
  request: AwsDeletionRequest,
  deleteSignIn: () => Promise<void>,
  confirm: string,
): Promise<DeletionOutcome> {
  if (confirm.trim() !== CONFIRM_WORD) {
    return { ok: false, status: 400, message: `Type ${CONFIRM_WORD} to confirm.` };
  }
  try {
    const res = (await request("/v2/account", { method: "DELETE", body: { confirm: CONFIRM_WORD } })) as { deleted?: boolean } | null;
    if (!res || res.deleted !== true) return { ok: false, status: 500, message: "Deleting your data did not complete." };
  } catch (err) {
    const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 503;
    return { ok: false, status, message: err instanceof Error ? err.message : "Deletion service unavailable." };
  }
  try {
    await deleteSignIn();
  } catch (err) {
    return { ok: false, status: 502, message: `Your data was deleted but removing your sign-in failed${err instanceof Error && err.message ? ` (${err.message})` : ""}. Try again.` };
  }
  return { ok: true };
}
