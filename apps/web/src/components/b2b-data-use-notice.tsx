/**
 * Shared B2B data-use notice + consent checkbox (registration and order form).
 * Behind VITE_B2B_PILOT_ENABLED, same as the pages that render it.
 * Copy comes from lib/b2b/rules.ts (retention period there NEEDS LEGAL REVIEW).
 */
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import {
  B2B_ACCOUNT_DELETION_PATH,
  B2B_DATA_CONSENT_LABEL,
  B2B_DATA_USE_COLLECT,
  B2B_DATA_USE_CONTACT,
  B2B_DATA_USE_PURPOSE,
  B2B_DATA_USE_RECIPIENTS,
  B2B_DATA_USE_RETENTION,
  B2B_DATA_USE_RIGHTS,
  B2B_DATA_USE_TITLE,
  B2B_PRIVACY_CONTACT_EMAIL,
  B2B_PRIVACY_PATH,
} from "@/lib/b2b/rules";

export function B2BDataUseNotice({
  id,
  consented,
  onConsentChange,
  showConsent = true,
}: {
  id?: string;
  consented?: boolean;
  onConsentChange?: (value: boolean) => void;
  showConsent?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div
      id={id}
      className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm sm:col-span-2"
    >
      <p className="font-medium text-foreground">{t(...B2B_DATA_USE_TITLE)}</p>
      <p>{t(...B2B_DATA_USE_COLLECT)}</p>
      <p>{t(...B2B_DATA_USE_PURPOSE)}</p>
      <p>{t(...B2B_DATA_USE_RECIPIENTS)}</p>
      <p>{t(...B2B_DATA_USE_RIGHTS)}</p>
      <p>{t(...B2B_DATA_USE_RETENTION)}</p>
      <p>
        {t(...B2B_DATA_USE_CONTACT)}{" "}
        <a className="underline" href={`mailto:${B2B_PRIVACY_CONTACT_EMAIL}`}>
          <bdi dir="ltr">{B2B_PRIVACY_CONTACT_EMAIL}</bdi>
        </a>
        .{" "}
        <Link href={B2B_PRIVACY_PATH} className="underline">
          {t("Privacy Policy", "سياسة الخصوصية")}
        </Link>
        {" · "}
        <Link href={B2B_ACCOUNT_DELETION_PATH} className="underline">
          {t("Account & data deletion", "حذف الحساب والبيانات")}
        </Link>
        .
      </p>
      {showConsent ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={Boolean(consented)}
            onChange={(e) => onConsentChange?.(e.target.checked)}
          />
          <span>{t(...B2B_DATA_CONSENT_LABEL)}</span>
        </label>
      ) : null}
    </div>
  );
}
