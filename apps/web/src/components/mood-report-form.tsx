import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useLanguage } from "@/lib/i18n";
import { MOODS, type Mood, type SubjectType } from "@/lib/mood-indicator/core";
import { AGE_BANDS, CRISIS_RESOURCES, MAX_FREE_TEXT, SEX_OPTIONS, flagReport, validateReport, type AgeBand, type MoodReportInput, type SexOption } from "@/lib/mood-indicator/report";
import { submitMoodReport } from "@/lib/mood-indicator/api";
import { moodLabel } from "@/lib/mood-indicator/labels";

const AGE_LABEL: Record<AgeBand, string> = { under_18: "<18", "18_24": "18–24", "25_34": "25–34", "35_44": "35–44", "45_54": "45–54", "55_64": "55–64", "65_plus": "65+" };

export function CrisisResources() {
  const { t } = useLanguage();
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription className="space-y-2">
        <p className="font-semibold">{t("If you are thinking about harming yourself, please reach out now. You are not alone.", "لو بتفكر تؤذي نفسك، من فضلك اطلب المساعدة الآن. أنت مش لوحدك.")}</p>
        <ul className="space-y-1">
          {CRISIS_RESOURCES.map((r) => (
            <li key={r.id}>{t(r.en, r.ar)}: {"phone" in r ? <a className="underline font-semibold" href={`tel:${r.phone}`}>{r.phone}</a> : <a className="underline" href={r.url} target="_blank" rel="noopener noreferrer">{r.url}</a>}</li>
          ))}
        </ul>
        <p className="text-xs">{t("A member of our team will review your report, but we cannot respond to emergencies.", "سيراجع أحد أفراد فريقنا تقريرك، لكن لا يمكننا الاستجابة لحالات الطوارئ.")}</p>
      </AlertDescription>
    </Alert>
  );
}

const FIELD_HINT: Record<string, [string, string]> = {
  attested: ["confirm it is your own experience", "تأكيد أنها تجربتك الشخصية"],
  dose: ["dose or amount", "الجرعة أو الكمية"],
  duration_days: ["number of days (whole number)", "عدد الأيام (رقم صحيح)"],
  age_band: ["age group", "الفئة العمرية"],
  onset_days: ["start day (whole number)", "يوم البداية (رقم صحيح)"],
  free_text: ["shorter text", "نص أقصر"],
};

export function MoodReportForm({ subjectType, subjectKey, productRef, onDone }: { subjectType: SubjectType; subjectKey: string; productRef: string | null; onDone: () => void }) {
  const { t, language } = useLanguage();
  const ar = language === "ar";
  const [dose, setDose] = useState("");
  const [duration, setDuration] = useState("");
  const [age, setAge] = useState<AgeBand | "">("");
  const [sex, setSex] = useState<SexOption>("prefer_not_to_say");
  const [scores, setScores] = useState<Record<Mood, number>>({ anxiety: 0, low_mood: 0, irritability: 0, sleep_disruption: 0, euphoria: 0 });
  const [onset, setOnset] = useState("");
  const [stopped, setStopped] = useState(false);
  const [text, setText] = useState("");
  const [attested, setAttested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string; crisis?: boolean } | null>(null);

  const input: MoodReportInput = {
    subject_type: subjectType, subject_key: subjectKey, product_ref: productRef, dose: dose.trim(), duration_days: Number(duration), age_band: age as AgeBand, sex, scores,
    onset_days: onset === "" ? null : Number(onset), stopped_early: stopped, free_text: text, attested,
  };
  const problems = validateReport(input);
  const localCrisis = flagReport({ scores, free_text: text }).show_crisis_resources;
  const isFood = subjectType !== "medicine_ingredient";

  async function submit() {
    setBusy(true);
    let r: Awaited<ReturnType<typeof submitMoodReport>>;
    try {
      r = await submitMoodReport(input);
    } catch {
      r = { success: false, error: t("Could not send the report.", "تعذر إرسال التقرير.") };
    } finally {
      setBusy(false);
    }
    if (r.success) {
      setResult({ ok: true, crisis: Boolean(r.show_crisis_resources || localCrisis), msg: t("Thank you. Your report is private and waits for review. It is never shown on its own; only reviewed, combined results appear.", "شكرًا. تقريرك خاص وينتظر المراجعة. لا يُعرض منفردًا أبدًا؛ تظهر فقط النتائج المجمعة بعد المراجعة.") });
      onDone();
    } else setResult({ ok: false, msg: r.error || t("Could not send the report.", "تعذر إرسال التقرير.") });
  }

  if (result?.ok) return <div className="space-y-3">{result.crisis ? <CrisisResources /> : null}<p className="text-sm">{result.msg}</p></div>;

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!busy && !problems.length) void submit(); }}>
      <p className="text-xs text-muted-foreground">{t("Share how you felt. Do not include names, phone numbers or advice for others. This is not a way to reach a doctor.", "شارك بما شعرت به. لا تكتب أسماء أو أرقام هواتف أو نصائح للآخرين. هذه ليست وسيلة للتواصل مع طبيب.")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="mr-dose">{isFood ? t("Amount (e.g. 2 cups a day)", "الكمية (مثلاً كوبين يوميًا)") : t("Dose (e.g. 20 mg once daily)", "الجرعة (مثلاً ٢٠ مجم مرة يوميًا)")} *</Label><Input id="mr-dose" maxLength={80} value={dose} onChange={(e) => setDose(e.target.value)} required /></div>
        <div><Label htmlFor="mr-dur">{t("For how many days?", "لمدة كم يوم؟")} *</Label><Input id="mr-dur" type="number" min={1} max={3650} value={duration} onChange={(e) => setDuration(e.target.value)} required /></div>
        <div><Label htmlFor="mr-age">{t("Age group", "الفئة العمرية")} *</Label>
          <select id="mr-age" className="w-full rounded border bg-background p-2 text-sm" value={age} onChange={(e) => setAge(e.target.value as AgeBand)} required>
            <option value="">—</option>{AGE_BANDS.map((a) => <option key={a} value={a}>{AGE_LABEL[a]}</option>)}
          </select></div>
        <div><Label htmlFor="mr-sex">{t("Sex", "الجنس")}</Label>
          <select id="mr-sex" className="w-full rounded border bg-background p-2 text-sm" value={sex} onChange={(e) => setSex(e.target.value as SexOption)}>
            {SEX_OPTIONS.map((s) => <option key={s} value={s}>{s === "female" ? t("Female", "أنثى") : s === "male" ? t("Male", "ذكر") : t("Prefer not to say", "أفضل عدم الذكر")}</option>)}
          </select></div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("How strong was each change? 0 = none, 5 = very strong", "ما مدى قوة كل تغيير؟ ٠ = لا يوجد، ٥ = قوي جدًا")}</legend>
        {MOODS.map((m) => (
          <div key={m} className="flex items-center gap-3">
            <Label htmlFor={`mr-${m}`} className="w-40 text-sm">{t(...moodLabel(m))}</Label>
            <input id={`mr-${m}`} type="range" min={0} max={5} step={1} value={scores[m]} onChange={(e) => setScores({ ...scores, [m]: Number(e.target.value) })} className="flex-1" />
            <span className="w-4 text-sm">{scores[m]}</span>
          </div>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="mr-onset">{t("Started after how many days? (optional)", "بدأ بعد كم يوم؟ (اختياري)")}</Label><Input id="mr-onset" type="number" min={0} max={3650} value={onset} onChange={(e) => setOnset(e.target.value)} /></div>
        <label className="flex items-center gap-2 text-sm pt-6"><Checkbox checked={stopped} onCheckedChange={(v) => setStopped(v === true)} />{t("I stopped earlier than planned", "توقفت قبل الموعد المخطط")}</label>
      </div>
      <div><Label htmlFor="mr-text">{t("What did you feel? (optional)", "بماذا شعرت؟ (اختياري)")}</Label><Textarea id="mr-text" maxLength={MAX_FREE_TEXT} value={text} onChange={(e) => setText(e.target.value)} /></div>
      {localCrisis ? <CrisisResources /> : null}
      <label className="flex items-start gap-2 text-sm"><Checkbox checked={attested} onCheckedChange={(v) => setAttested(v === true)} className="mt-0.5" />
        {isFood ? t("I consumed this myself and I am reporting my own experience.", "تناولت هذا بنفسي وأبلغ عن تجربتي الشخصية.") : t("I took this medicine myself and I am reporting my own experience.", "تناولت هذا الدواء بنفسي وأبلغ عن تجربتي الشخصية.")}</label>
      {problems.length && (dose || duration || age || attested) ? (
        <p className="text-xs text-muted-foreground">{t("Still needed: ", "مطلوب أيضًا: ")}{problems.map((p) => FIELD_HINT[p.split(".")[0]]?.[ar ? 1 : 0] ?? p).filter((v, i, a) => a.indexOf(v) === i).join(", ")}</p>
      ) : null}
      {result && !result.ok ? <p className="text-sm text-destructive">{result.msg}</p> : null}
      <Button type="submit" disabled={busy || problems.length > 0}>{busy ? t("Sending…", "جارٍ الإرسال…") : t("Send for review", "أرسل للمراجعة")}</Button>
    </form>
  );
}
