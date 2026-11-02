import { useState } from "react";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { SERVICE_CATEGORIES, REQUEST_STATUSES, type RequestStatus } from "@/lib/marketplace/rules";
import { me, report } from "@/lib/marketplace/api";

export function useCategoryLabel() {
  const { t } = useLanguage();
  return (id: string) => {
    const c = SERVICE_CATEGORIES.find((x) => x.id === id);
    return c ? t(c.en, c.ar) : id;
  };
}

const STATUS_LABELS: Record<RequestStatus, [string, string]> = {
  requested: ["Requested", "تم الطلب"],
  quoted: ["Quoted", "تم إرسال عروض"],
  accepted: ["Accepted", "مقبول"],
  in_progress: ["In progress", "قيد التنفيذ"],
  completed: ["Completed", "مكتمل"],
  cancelled: ["Cancelled", "ملغي"],
};
export function useStatusLabel() {
  const { t } = useLanguage();
  return (s: RequestStatus) => t(...STATUS_LABELS[s]);
}

export function MarketDisclaimer() {
  const { t } = useLanguage();
  return (
    <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">
      {t(
        "Services only — no medicines or products are sold here. Providers self-declare their licences; a “Verified” badge means an admin reviewed it. This is not medical advice; for emergencies call 123.",
        "خدمات فقط — لا يتم بيع أدوية أو منتجات هنا. مقدمو الخدمة يصرّحون بتراخيصهم بأنفسهم؛ وشارة «موثّق» تعني أن الإدارة راجعتها. هذا ليس نصيحة طبية؛ في الطوارئ اتصل بـ 123.",
      )}
    </p>
  );
}

export function StatusTimeline({ status, entries }: { status: RequestStatus; entries: { status: RequestStatus; at: string }[] }) {
  const label = useStatusLabel();
  const flow = REQUEST_STATUSES.filter((s) => s !== "cancelled");
  const seen = new Set(entries.map((e) => e.status));
  return (
    <ol className="flex flex-wrap gap-2 text-xs" aria-label="timeline">
      {(status === "cancelled" ? [...flow.filter((s) => seen.has(s)), "cancelled" as const] : flow).map((s) => (
        <li key={s} className={`rounded-full px-2 py-1 ${seen.has(s) ? "bg-emerald-100 text-emerald-900" : "bg-muted text-muted-foreground"} ${s === status ? "font-semibold ring-1 ring-emerald-600" : ""}`}>
          {label(s)}
        </li>
      ))}
    </ol>
  );
}

export function ReportButton({ type, id }: { type: "request" | "provider" | "listing" | "message" | "quote"; id: string }) {
  const { t } = useLanguage();
  const [done, setDone] = useState(false);
  if (done) return <span className="text-xs text-muted-foreground">{t("Reported — thank you", "تم الإبلاغ — شكرًا")}</span>;
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        const reason = window.prompt(t("Why are you reporting this?", "لماذا تبلّغ عن هذا؟"));
        if (!reason) return;
        try {
          await me(); // must be signed in
          await report({ type, id }, reason);
          setDone(true);
        } catch (e) {
          window.alert(String((e as Error).message || e));
        }
      }}
    >
      {t("Report", "إبلاغ")}
    </Button>
  );
}
