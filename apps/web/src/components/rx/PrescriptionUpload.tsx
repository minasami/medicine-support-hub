import { useState } from "react";
import { Camera, Loader2, Upload } from "lucide-react";
import { ID } from "appwrite";
import { account, storage } from "@/lib/appwrite";
import { execRx } from "@/lib/rx-exec";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useLocation } from "wouter";
import { useLanguage } from "@/lib/i18n";
import { OcrAiDisclaimer } from "@/components/ocr-ai-disclaimer";
import { recognizeDocumentText } from "@/lib/document-ocr";

const BUCKET = import.meta.env.VITE_APPWRITE_RX_BUCKET || "prescription-images";

export default function PrescriptionUpload() {
  const { t } = useLanguage();
  const [, nav] = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Pharmacist review is opt-in and starts unticked on every visit.
  const [reviewerOptIn, setReviewerOptIn] = useState(false);

  async function handleFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      try {
        await account.get();
      } catch {
        nav(`/patient-auth?next=${encodeURIComponent("/rx/upload")}`);
        return;
      }
      const ocr = await recognizeDocumentText(file);
      const uploaded = await storage.createFile(BUCKET, ID.unique(), file);
      // Owner is derived server-side from the session JWT; no user id is sent.
      const data = await execRx<{ prescription_id?: string }>("ocr-prescription-parser", {
        imageId: uploaded.$id,
        text: ocr.text || undefined,
        ocr_source: ocr.source,
        reviewer_optin: reviewerOptIn,
      });
      if (!data.success || !data.prescription_id) {
        throw new Error(data.error || t("Parse failed", "فشل التحليل"));
      }
      nav(`/prescription/review/${data.prescription_id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-lg space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold text-teal-800">
        {t("Upload prescription", "رفع الروشتة")}
      </h1>
      <p className="text-sm text-muted-foreground">
        {t(
          "Photograph or choose a prescription image. On the phone we use ML Kit; in the browser we use Tesseract.js (English + Arabic). AI is assistive only — a licensed pharmacist must verify every item.",
          "صوّر الروشتة أو اختر صورة. على الهاتف ML Kit وفي المتصفح Tesseract.js. الذكاء الاصطناعي مساعد فقط.",
        )}
      </p>
      <OcrAiDisclaimer />
      <div className="flex items-start gap-3 rounded-xl border p-3 text-sm">
        <Checkbox
          id="rx-reviewer-optin"
          checked={reviewerOptIn}
          disabled={busy}
          onCheckedChange={(v) => setReviewerOptIn(v === true)}
          className="mt-0.5"
        />
        <label htmlFor="rx-reviewer-optin" className="cursor-pointer leading-snug">
          {t(
            "Optional: let a small group of verified pharmacists review the medicines the AI read from this prescription, to correct reading mistakes. If you leave this unticked, only you and the pharmacy you send the order to will see it.",
            "اختياري: أوافق على أن يراجع عدد محدود من الصيادلة المعتمدين الأدوية التي قرأها الذكاء الاصطناعي من هذه الروشتة لتصحيح أخطاء القراءة. إذا تركت هذا المربع دون تحديد، فلن يراها إلا أنت والصيدلية التي ترسل إليها الطلب.",
          )}
        </label>
      </div>
      <label className="flex cursor-pointer flex-col items-center gap-3 rounded-2xl border border-dashed border-teal-300 bg-teal-50/40 p-8 text-center">
        {busy ? <Loader2 className="h-8 w-8 animate-spin text-teal-700" /> : <Camera className="h-8 w-8 text-teal-700" />}
        <span className="text-sm font-medium">
          {busy ? t("Reading the prescription…", "قراءة الروشتة…") : t("Take photo or choose file", "التقط صورة أو اختر ملفًا")}
        </span>
        <input type="file" accept="image/*" capture="environment" className="hidden" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); }} />
      </label>
      <Button type="button" variant="outline" className="w-full rounded-full" disabled={busy} asChild>
        <label>
          <Upload className="mr-2 h-4 w-4" />
          {t("Upload from gallery", "رفع من المعرض")}
          <input type="file" accept="image/*" className="hidden" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleFile(f); }} />
        </label>
      </Button>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <p className="text-xs text-muted-foreground">
        <a href="/prescription-ocr" className="underline">{t("Or paste prescription text instead", "أو الصق نص الروشتة بدلًا من ذلك")}</a>
      </p>
    </section>
  );
}
