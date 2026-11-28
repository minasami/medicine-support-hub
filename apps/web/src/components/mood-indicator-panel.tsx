import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Brain, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { MIN_REPORTS_FOR_COMMUNITY_NUMBER, MOODS, type Mood, type ResearchClaim, type SubjectType } from "@/lib/mood-indicator/core";
import { fetchClaims, fetchMoodScores, type MoodScoreRow } from "@/lib/mood-indicator/api";
import { moodIndicatorEnabled } from "@/lib/mood-indicator/flags";
import { MoodReportForm } from "@/components/mood-report-form";
import { moodLabel } from "@/lib/mood-indicator/labels";


const CONF_LABEL: Record<string, [string, string]> = {
  high: ["High-quality evidence", "أدلة عالية الجودة"],
  medium: ["Medium-quality evidence", "أدلة متوسطة الجودة"],
  low: ["Limited evidence", "أدلة محدودة"],
  no_data: ["No verified research data", "لا توجد بيانات بحثية موثقة"],
};

function Bar({ value, color, label }: { value: number | null; color: "blue" | "purple" | "green"; label: string }) {
  const cls = color === "blue" ? "bg-blue-600" : color === "purple" ? "bg-purple-600" : "bg-emerald-600";
  return (
    <div className="space-y-1" role="img" aria-label={value == null ? label : `${label}: ${value} / 5`}>
      <div className="flex justify-between text-xs"><span>{label}</span><span>{value == null ? "—" : `${value.toFixed(1)} / 5`}</span></div>
      <div className="h-2 w-full rounded bg-muted">{value != null ? <div className={`h-2 rounded ${cls}`} style={{ width: `${Math.max(0, Math.min(100, (value / 5) * 100))}%` }} /> : null}</div>
    </div>
  );
}

function safeHttpsUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

function Citation({ c }: { c: ResearchClaim }) {
  const href = safeHttpsUrl(c.citation_url);
  const label = `${c.title}${c.pmid ? ` (PMID ${c.pmid})` : ""}`;
  return (
    <li className="text-xs">
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className="underline inline-flex items-center gap-1">
          {label} <ExternalLink className="h-3 w-3" />
        </a>
      ) : (
        <span>{label}</span>
      )}
      {c.frequency_band && c.frequency_band !== "not_stated" ? <span className="text-muted-foreground"> · {c.frequency_band.replace("_", " ")}</span> : null}
      {c.quote ? <p className="text-muted-foreground italic">“{c.quote.slice(0, 240)}”</p> : null}
    </li>
  );
}

function MoodRow({ mood, row, claims }: { mood: Mood; row: MoodScoreRow | undefined; claims: ResearchClaim[] }) {
  const { t } = useLanguage();
  const [en, ar] = moodLabel(mood);
  const labels = row?.labels_count ?? 0;
  const studies = row?.studies_count ?? 0;
  const rawConf = row?.research_confidence ?? (claims.length ? "low" : "no_data");
  const conf = Object.hasOwn(CONF_LABEL, rawConf) ? rawConf : "no_data";
  const reports = row?.community_reports ?? 0;
  const communityShown = row?.community_score != null && reports >= MIN_REPORTS_FOR_COMMUNITY_NUMBER;
  const gated = row && row.badge !== "none" && row.final_score != null;
  return (
    <div className="space-y-2 border-t pt-3 first:border-t-0 first:pt-0">
      <p className="font-medium text-sm">{t(en, ar)}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Bar value={row?.research_score ?? null} color="blue" label={t("What research says", "ما تقوله الأبحاث")} />
          <p className="text-xs text-muted-foreground mt-1">{t(...CONF_LABEL[conf])}{studies || labels ? ` · ${t(`${labels} labels, ${studies} studies`, `${labels} نشرات، ${studies} دراسات`)}` : ""}</p>
        </div>
        <div>
          <Bar value={communityShown ? row!.community_score : null} color="purple" label={t(`What ${reports} reviewed reports say`, `ما تقوله ${reports} تقارير تمت مراجعتها`)} />
          {!communityShown ? <p className="text-xs text-muted-foreground mt-1">{t(`Shown after ${MIN_REPORTS_FOR_COMMUNITY_NUMBER} reviewed reports`, `يظهر بعد ${MIN_REPORTS_FOR_COMMUNITY_NUMBER} تقارير تمت مراجعتها`)}</p> : null}
        </div>
      </div>
      {gated ? (
        <div className="space-y-1">
          <Bar value={row!.final_score} color="green" label={t("Combined indicator", "المؤشر المجمع")} />
          <Badge variant={row!.badge === "high" ? "default" : "secondary"}>
            {row!.badge === "high"
              ? t("High confidence", "ثقة عالية")
              : t(`Moderate confidence · based on ${studies + labels} sources + ${reports} reports`, `ثقة متوسطة · مبني على ${studies + labels} مصادر و${reports} تقارير`)}
          </Badge>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("Not enough high-confidence data yet. We need more reviewed reports to confirm this.", "لا توجد بيانات كافية عالية الثقة بعد. نحتاج لمزيد من التقارير المراجعة للتأكيد.")}</p>
      )}
      {claims.length ? <ul className="space-y-1 pl-4 list-disc">{claims.slice(0, 5).map((c, i) => <Citation key={i} c={c} />)}</ul> : null}
    </div>
  );
}

export function MoodIndicatorPanel({ subjectType, subjectKeys, subjectLabel, productRef }: { subjectType: SubjectType; subjectKeys: string[]; subjectLabel: string; productRef?: string | null }) {
  const { t } = useLanguage();
  const { session } = usePatientAuth();
  const [rows, setRows] = useState<MoodScoreRow[]>([]);
  const [claims, setClaims] = useState<ResearchClaim[]>([]);
  const [interactions, setInteractions] = useState<ResearchClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [reportKey, setReportKey] = useState<string | null>(null);
  const keysSig = subjectKeys.join(",");
  const enabled = moodIndicatorEnabled();

  useEffect(() => {
    if (!enabled || !subjectKeys.length) return;
    let cancelled = false;
    setLoading(true);
    void Promise.all([fetchMoodScores(subjectType, subjectKeys), fetchClaims(subjectType, subjectKeys)])
      .then(([s, c]) => {
        if (cancelled) return;
        setRows(s);
        setClaims(c.claims);
        setInteractions(c.interactions);
      })
      .catch(() => {
        if (cancelled) return;
        setRows([]);
        setClaims([]);
        setInteractions([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, subjectType, keysSig]);

  if (!enabled || !subjectKeys.length) return null;
  const signedIn = Boolean(session?.user?.id);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><Brain className="h-4 w-4" />{t("Mood & mental side effects", "المزاج والآثار النفسية")}</CardTitle>
        <p className="text-xs text-muted-foreground">{t("Educational, not medical advice. Numbers are shown only when confidence is high enough. Do not change or stop a medicine without your doctor or pharmacist.", "معلومات تثقيفية وليست نصيحة طبية. تظهر الأرقام فقط عند ثقة كافية. لا تغيّر أو توقف أي دواء بدون طبيبك أو الصيدلي.")}</p>
      </CardHeader>
      <CardContent className="space-y-5">
        {loading ? <p className="text-sm text-muted-foreground">{t("Loading…", "جارٍ التحميل…")}</p> : null}
        {!loading && subjectKeys.map((key) => {
          const keyRows = rows.filter((r) => r.subject_key === key);
          const keyClaims = claims.filter((c) => c.subject_key === key);
          const empty = !keyRows.some((r) => r.research_score != null || r.community_reports > 0) && !keyClaims.length;
          return (
            <section key={key} className="space-y-3">
              {subjectKeys.length > 1 ? <p className="text-sm font-semibold">{key.replace(/_/g, " ")}</p> : null}
              {empty ? (
                <p className="text-sm text-muted-foreground">{t("No verified research data yet for this ingredient.", "لا توجد بيانات بحثية موثقة بعد لهذه المادة.")}</p>
              ) : (
                MOODS.map((m) => <MoodRow key={m} mood={m} row={keyRows.find((r) => r.mood === m)} claims={keyClaims.filter((c) => c.mood === m)} />)
              )}
              {signedIn ? (
                <Button size="sm" variant="outline" onClick={() => setReportKey(key)}>{t("Share your experience", "شارك تجربتك")}</Button>
              ) : (
                <Link href="/login" className="text-sm underline">{t("Sign in to share your experience", "سجّل الدخول لمشاركة تجربتك")}</Link>
              )}
            </section>
          );
        })}
        <Link href="/foods" className="block text-xs underline">{t("Foods & mood: what research says about coffee, grapefruit and more", "الأطعمة والمزاج: ماذا تقول الأبحاث عن القهوة والجريب فروت وغيرها")}</Link>
        {interactions.length ? (
          <section className="space-y-2 border-t pt-3">
            <p className="text-sm font-semibold">{t("Food–medicine interactions (reviewed sources)", "تداخلات الطعام والدواء (مصادر تمت مراجعتها)")}</p>
            <ul className="space-y-1 pl-4 list-disc">
              {interactions.slice(0, 8).map((c, i) => (
                <li key={i} className="text-xs"><span className="font-medium">{c.subject_key.replace(/_/g, " ")} + {String(c.interaction_with).replace(/_/g, " ")}</span> · {t(...moodLabel(c.mood))} <ul className="pl-2"><Citation c={c} /></ul></li>
              ))}
            </ul>
          </section>
        ) : null}
      </CardContent>
      <Dialog open={reportKey != null} onOpenChange={(o) => !o && setReportKey(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{t(`Your experience with ${subjectLabel}`, `تجربتك مع ${subjectLabel}`)}{reportKey && subjectKeys.length > 1 ? ` · ${reportKey.replace(/_/g, " ")}` : ""}</DialogTitle></DialogHeader>
          {reportKey ? <MoodReportForm subjectType={subjectType} subjectKey={reportKey} productRef={productRef ?? null} onDone={() => undefined} /> : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
