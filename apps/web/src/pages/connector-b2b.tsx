import { useEffect, useState } from "react";
import { Link } from "wouter";
import { FindNearbyAvailability, EDA_REFERRAL_NOTE_AR, EDA_REFERRAL_NOTE_EN } from "@/components/find-nearby-availability";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { executeConnector } from "@/lib/connector-service";
import { b2bPilotEnabled } from "@/lib/b2b/flags";
import { B2B_REGISTER_PATH, CONNECTOR_BUSINESS_PATH } from "@/lib/b2b/nav";
import { loginNextHref } from "@/lib/auth-return";

export default function ConnectorB2BPage() {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const { isAuthenticated } = usePatientAuth();
  const [allowed, setAllowed] = useState(false);
  const [checked, setChecked] = useState(false);
  const [medicineId, setMedicineId] = useState("");

  useEffect(() => {
    if (!isAuthenticated) {
      setAllowed(false);
      setChecked(true);
      return;
    }
    void executeConnector<{ providers: unknown[]; is_admin?: boolean }>("list_my_providers", {}, { requireSession: true })
      .then((result) => {
        setAllowed(Boolean(result.is_admin || (result.providers || []).length > 0));
      })
      .catch(() => setAllowed(false))
      .finally(() => setChecked(true));
  }, [isAuthenticated]);

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4" dir={ar ? "rtl" : "ltr"}>
      <h1 className="text-xl font-semibold">{t("Business availability search", "بحث التوافر للأعمال")}</h1>
      <p className="text-sm text-muted-foreground">{ar ? EDA_REFERRAL_NOTE_AR : EDA_REFERRAL_NOTE_EN}</p>
      {b2bPilotEnabled() ? (
        <p className="text-sm">
          <Link href={B2B_REGISTER_PATH} className="text-sky-700 underline">
            {t(
              "Register your pharmacy or warehouse to send an order request to a company.",
              "سجّل صيدليتك أو مخزنك لإرسال طلب توريد إلى شركة.",
            )}
          </Link>
        </p>
      ) : null}
      {!isAuthenticated ? (
        <Link href={loginNextHref(CONNECTOR_BUSINESS_PATH)} className="text-sky-700 underline">{t("Sign in with a pharmacy or retailer account.", "سجّل الدخول بحساب صيدلية أو تاجر تجزئة.")}</Link>
      ) : !checked ? (
        <p className="text-sm text-muted-foreground">{t("Checking access…", "جاري التحقق من الصلاحية…")}</p>
      ) : !allowed ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "This view is for signed-in members of an onboarded pharmacy, retailer, warehouse, distributor, or manufacturer team. Ask an administrator to add your user id when they onboard the provider.",
            "هذا العرض لأعضاء فريق صيدلية أو تاجر تجزئة أو مخزن أو موزع أو شركة مصنّعة مُدرَج. اطلب من المشرف إضافة معرّف المستخدم عند إدراج مقدم الخدمة.",
          )}
        </p>
      ) : (
        <>
          <Input
            placeholder={t("Optional catalog medicine id to filter", "معرّف دواء اختياري من الكتالوج للتصفية")}
            value={medicineId}
            onChange={(event) => setMedicineId(event.target.value)}
          />
          <FindNearbyAvailability medicineId={medicineId.trim() || undefined} allowB2BFilters compact={false} />
        </>
      )}
    </main>
  );
}
