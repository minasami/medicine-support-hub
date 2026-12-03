/**
 * "3e. B2B pilot" section of /privacy. Rendered only when VITE_B2B_PILOT_ENABLED=true, so the
 * public policy never describes a pilot that is not live. Every paragraph is the SAME text shown on
 * the registration and order forms (lib/b2b/rules.ts), so the notice, the consent and the policy cannot drift.
 * The retention period in that text NEEDS LEGAL REVIEW (see rules.ts).
 */
import { Link } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { b2bPilotEnabled } from "@/lib/b2b/flags";
import {
  B2B_ACCOUNT_DELETION_PATH,
  B2B_DATA_USE_COLLECT,
  B2B_DATA_USE_PURPOSE,
  B2B_DATA_USE_RECIPIENTS,
  B2B_DATA_USE_RETENTION,
  B2B_DATA_USE_RIGHTS,
  B2B_PRIVACY_CONTACT_EMAIL,
} from "@/lib/b2b/rules";

export function B2BPrivacySection() {
  const { t } = useLanguage();
  if (!b2bPilotEnabled()) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-bold text-foreground">
        {t(
          "3e. B2B Pilot: Pharmacies and Distributors",
          "٣هـ. تجربة B2B: الصيدليات والمخازن",
        )}
      </h2>
      <p>{t(...B2B_DATA_USE_COLLECT)}</p>
      <p>{t(...B2B_DATA_USE_PURPOSE)}</p>
      <p>{t(...B2B_DATA_USE_RECIPIENTS)}</p>
      <p>{t(...B2B_DATA_USE_RIGHTS)}</p>
      <p>{t(...B2B_DATA_USE_RETENTION)}</p>
      <p>
        {t(
          "When you register or send your first request we record the time and the version of the notice you agreed to. To exercise your rights or withdraw consent, email",
          "عند التسجيل أو إرسال أول طلب نسجّل وقت موافقتك وإصدار التنويه الذي وافقت عليه. ولممارسة حقوقك أو سحب موافقتك راسلنا على",
        )}{" "}
        <a className="underline" href={`mailto:${B2B_PRIVACY_CONTACT_EMAIL}`}>
          <bdi dir="ltr">{B2B_PRIVACY_CONTACT_EMAIL}</bdi>
        </a>
        .{" "}
        <Link
          href={B2B_ACCOUNT_DELETION_PATH}
          className="underline text-emerald-700 dark:text-emerald-400"
        >
          {t("Account & data deletion", "حذف الحساب والبيانات")}
        </Link>
        .
      </p>
    </section>
  );
}
