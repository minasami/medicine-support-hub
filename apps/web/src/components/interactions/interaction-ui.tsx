import { ExternalLink, Info, TriangleExclamationPoint } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { useLanguage } from "@/lib/i18n";
import { vocabEntry } from "@/lib/interactions/vocabulary";
import type { InteractionKind, InteractionRecord, Severity, SubjectRef } from "@/lib/interactions/types";

type T = (en: string, ar: string) => string;

/** "20261207" -> "2026-12-07". */
function formatLabelDate(value: string): string {
  const s = String(value || "");
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
}

export function severityLabel(s: Severity, t: T): string {
  switch (s) {
    case "contraindicated": return t("Do not combine (contraindicated)", "لا يجوز الجمع (موانع استعمال)");
    case "major": return t("Major", "خطير");
    case "moderate": return t("Moderate", "متوسط");
    case "minor": return t("Minor", "بسيط");
    case "not_stated": return t("Severity not stated in the label row", "لم تذكر نشرة الدواء درجة الخطورة");
  }
}

export const SEVERITY_CLASS: Record<Severity, string> = {
  contraindicated: "bg-red-700 text-white hover:bg-red-700",
  major: "bg-orange-600 text-white hover:bg-orange-600",
  moderate: "bg-amber-400 text-amber-950 hover:bg-amber-400",
  minor: "bg-slate-200 text-slate-800 hover:bg-slate-200",
  not_stated: "bg-white text-slate-700 border border-slate-300 hover:bg-white",
};

export function kindLabel(k: InteractionKind, t: T): string {
  switch (k) {
    case "drug_drug": return t("Medicine + medicine", "دواء + دواء");
    case "drug_food": return t("Medicine + food or drink", "دواء + طعام أو مشروب");
    case "drug_alcohol": return t("Medicine + alcohol", "دواء + كحول");
    case "drug_supplement": return t("Medicine + supplement or herb", "دواء + مكمل غذائي أو عشب");
    case "drug_condition": return t("Medicine + health condition", "دواء + حالة صحية");
    case "drug_lab": return t("Medicine + lab test", "دواء + تحليل معملي");
  }
}

export function subjectLabel(s: SubjectRef, t: T): string {
  if (s.type === "medicine_ingredient") {
    return s.key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const v = vocabEntry(s.type, s.key);
  return v ? t(v.en, v.ar) : s.key.replace(/_/g, " ");
}

export function adviceFor(kind: InteractionKind, t: T): string {
  switch (kind) {
    case "drug_condition": return t("Ask your pharmacist or doctor whether this medicine suits you.", "اسأل الصيدلي أو الطبيب إن كان هذا الدواء مناسبًا لك.");
    case "drug_lab": return t("Tell the lab and your doctor which medicines you take.", "أخبر المعمل والطبيب بالأدوية التي تتناولها.");
    default: return t("Ask your pharmacist or doctor before combining these.", "اسأل الصيدلي أو الطبيب قبل الجمع بينهما.");
  }
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const { t } = useLanguage();
  return <Badge className={SEVERITY_CLASS[severity]}>{severityLabel(severity, t)}</Badge>;
}

export function InteractionsDisclaimer() {
  const { t } = useLanguage();
  return (
    <Alert className="border-sky-200 bg-sky-50">
      <Info className="h-4 w-4 text-sky-700" />
      <AlertDescription className="text-sky-950 text-sm">
        {t(
          "Educational information from official sources, not medical advice. It does not cover every possible interaction. Always ask your pharmacist or doctor before starting, stopping or combining medicines, and never change a dose on your own.",
          "معلومات تثقيفية من مصادر رسمية وليست نصيحة طبية، ولا تغطي كل التفاعلات الممكنة. اسأل الصيدلي أو الطبيب دائمًا قبل بدء أي دواء أو إيقافه أو الجمع بين الأدوية، ولا تغيّر الجرعة بنفسك.",
        )}
      </AlertDescription>
    </Alert>
  );
}

export function NotPublishedNotice() {
  const { t } = useLanguage();
  return (
    <Alert className="border-amber-200 bg-amber-50">
      <TriangleExclamationPoint className="h-4 w-4 text-amber-700" />
      <AlertDescription className="text-amber-950 text-sm">
        {t(
          "Interaction data is still being reviewed by a pharmacist and is not published yet. Until then, please ask your pharmacist to check your medicines.",
          "بيانات التفاعلات ما زالت قيد المراجعة من صيدلي ولم تُنشر بعد. إلى ذلك الحين، اطلب من الصيدلي مراجعة أدويتك.",
        )}
      </AlertDescription>
    </Alert>
  );
}

export function InteractionRecordCard({ record, title }: { record: InteractionRecord; title: string }) {
  const { t } = useLanguage();
  return (
    <div className="rounded-lg border bg-white p-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={record.severity} />
        <span dir="auto" className="font-semibold break-words">{title}</span>
        <span className="text-xs text-muted-foreground">{kindLabel(record.kind, t)}</span>
        {record.match_type === "class" ? (
          <span className="text-xs text-muted-foreground">{t("(matched by drug class)", "(مطابقة حسب الفئة الدوائية)")}</span>
        ) : null}
      </div>
      {record.clinical_effect ? (
        <p><span className="font-medium">{t("What can happen: ", "ما قد يحدث: ")}</span><span dir="ltr" className="inline">{record.clinical_effect}</span></p>
      ) : null}
      {record.mechanism && record.mechanism !== record.clinical_effect ? (
        <p className="text-muted-foreground"><span className="font-medium">{t("Why: ", "السبب: ")}</span><span dir="ltr" className="inline">{record.mechanism}</span></p>
      ) : null}
      <p>
        <span className="font-medium">{t("What to do: ", "ماذا تفعل: ")}</span>
        {record.management && record.management !== record.clinical_effect ? <span dir="ltr" className="inline">{record.management} </span> : null}
        <span>{adviceFor(record.kind, t)}</span>
      </p>
      {record.source_kind === "written_from_row" || String((record as { verification?: { method?: string } }).verification?.method || "").startsWith("summary") ? (
        <p className="text-xs text-muted-foreground">
          {t(
            "This warning is written by MedS Hub from the label's table row. The label's own words are quoted below.",
            "هذا التحذير من إعداد MedS Hub من جدول نشرة الدواء، وكلمات النشرة نفسها منقولة أدناه.",
          )}
        </p>
      ) : null}
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">{t("Source text and citations", "النص المصدر والمراجع")}</summary>
        <blockquote dir="ltr" className="mt-2 border-s-2 ps-2 italic">{record.source_excerpt}</blockquote>
        <ul className="mt-2 space-y-1">
          {record.citations.map((c) => (
            <li key={`${c.url}|${c.section || ""}`}>
              <a href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sky-700 underline-offset-4 hover:underline break-all">
                {c.title || c.url}
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              {c.section ? <span dir="ltr"> · {c.section.replace(/_/g, " ")}</span> : null}
              {c.effective ? (
                <span dir="ltr">
                  {" · "}
                  {t("label effective ", "تاريخ نشرة الملصق ")}
                  {formatLabelDate(c.effective)}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        {record.last_reviewed ? (
          <p className="mt-1">
            {t("Checked against the label on ", "تم التحقق من الملصق في ")}
            {record.last_reviewed}
            {record.reviewed_by ? <span dir="ltr"> · {record.reviewed_by}</span> : null}
          </p>
        ) : null}
      </details>
    </div>
  );
}
