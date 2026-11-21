import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { executeConnector } from "@/lib/connector-service";

type Inquiry = {
  $id: string;
  provider_id: string;
  requester_id: string;
  buyer_type: string;
  items_json?: string;
  message?: string;
  status: string;
  $createdAt?: string;
};

type Provider = { $id: string; display_name: string };

export default function ConnectorInquiriesPage() {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const { isAuthenticated } = usePatientAuth();
  const [mine, setMine] = useState<Inquiry[]>([]);
  const [inbox, setInbox] = useState<Inquiry[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!isAuthenticated) return;
    setError(null);
    try {
      const my = await executeConnector<{ inquiries: Inquiry[] }>("list_my_inquiries", {}, { requireSession: true });
      setMine(my.inquiries || []);
      const owned = await executeConnector<{ providers: Provider[] }>("list_my_providers", {}, { requireSession: true });
      const list = owned.providers || [];
      setProviders(list);
      const incoming: Inquiry[] = [];
      for (const provider of list) {
        const result = await executeConnector<{ inquiries: Inquiry[] }>(
          "list_provider_inquiries",
          { provider_id: provider.$id },
          { requireSession: true },
        );
        incoming.push(...(result.inquiries || []));
      }
      setInbox(incoming);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not load inquiries.", "تعذّر تحميل الاستفسارات."));
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  const updateStatus = async (inquiryId: string, status: "seen" | "closed") => {
    try {
      await executeConnector("update_inquiry_status", { inquiry_id: inquiryId, status }, { requireSession: true });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not update the inquiry.", "تعذّر تحديث الاستفسار."));
    }
  };

  const providerName = (id: string) => providers.find((p) => p.$id === id)?.display_name || id;

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4" dir={ar ? "rtl" : "ltr"}>
      <h1 className="text-xl font-semibold">{t("Availability inquiries", "استفسارات التوافر")}</h1>
      <p className="text-sm text-muted-foreground">
        {t("These are referrals, not orders or payments.", "هذه إحالات، وليست طلبات أو مدفوعات.")}
      </p>
      {!isAuthenticated ? (
        <Link href="/login" className="text-sky-700 underline">{t("Sign in to see your inquiries.", "سجّل الدخول لرؤية استفساراتك.")}</Link>
      ) : (
        <>
          {error ? <Alert><AlertDescription>{error}</AlertDescription></Alert> : null}
          <section className="space-y-2">
            <h2 className="text-base font-medium">{t("Sent by you", "أرسلتها أنت")}</h2>
            {mine.length === 0 ? <p className="text-sm text-muted-foreground">{t("You have not sent any inquiries yet.", "لم ترسل أي استفسار بعد.")}</p> : mine.map((row) => (
              <div key={row.$id} className="rounded-lg border p-3 text-sm">
                <p>{t("To provider", "إلى مقدم الخدمة")}: {row.provider_id} · {row.status}</p>
                {row.message ? <p className="text-muted-foreground">{row.message}</p> : null}
                {row.status !== "closed" ? (
                  <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => updateStatus(row.$id, "closed")}>
                    {t("Close", "إغلاق")}
                  </Button>
                ) : null}
              </div>
            ))}
          </section>
          <section className="space-y-2">
            <h2 className="text-base font-medium">{t("Inbox for your providers", "وارد مقدمي الخدمة لديك")}</h2>
            {inbox.length === 0 ? <p className="text-sm text-muted-foreground">{t("No inquiries for your providers yet.", "لا توجد استفسارات لمقدمي الخدمة لديك بعد.")}</p> : inbox.map((row) => (
              <div key={row.$id} className="rounded-lg border p-3 text-sm space-y-1">
                <p>{providerName(row.provider_id)} · {row.buyer_type} · {row.status}</p>
                {row.message ? <p className="text-muted-foreground">{row.message}</p> : null}
                <div className="flex gap-2">
                  {row.status === "sent" ? <Button type="button" size="sm" variant="outline" onClick={() => updateStatus(row.$id, "seen")}>{t("Mark seen", "تحديد كمقروء")}</Button> : null}
                  {row.status !== "closed" ? <Button type="button" size="sm" variant="outline" onClick={() => updateStatus(row.$id, "closed")}>{t("Close", "إغلاق")}</Button> : null}
                </div>
              </div>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
