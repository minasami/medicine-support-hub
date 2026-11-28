import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { MOODS, type SubjectType } from "@/lib/mood-indicator/core";
import { moodLabel } from "@/lib/mood-indicator/labels";
import { listModerationQueue, moderateReport, recomputeSubject, sweepBanned, type MoodReportRow, type MoodScoreRow } from "@/lib/mood-indicator/api";

type Decision = "approve" | "reject" | "outlier" | "spam";

/**
 * Reviewer queue for mood reports. The function decides who is a reviewer (admin label or confirmed
 * Management team member) on every call and is the only writer; this page just reflects its answer.
 */
export default function AdminMoodModeration() {
  const { t } = useLanguage();
  const { session } = usePatientAuth();
  const userId = session?.user?.id || "";
  const signedIn = Boolean(userId);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState<{ reporterId?: string; pending: { subject_type: SubjectType; subject_key: string }[] } | null>(null);
  const [reports, setReports] = useState<MoodReportRow[]>([]);
  const [alerts, setAlerts] = useState<MoodScoreRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});

  // The function decides who is a reviewer (admin label or confirmed Management team member).
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setError(null);
    try {
      const r = await listModerationQueue();
      if (seq !== loadSeq.current) return; // a newer load (or a user switch) superseded this one
      if (!r.success) {
        if (/reviewers only|sign in/i.test(r.error || "")) setAuthorized(false);
        else setError(r.error || "Could not load the queue");
        return;
      }
      setAuthorized(true);
      setReports(r.reports || []);
      setAlerts(r.divergence_alerts || []);
    } catch {
      if (seq === loadSeq.current) setError("Could not load the queue");
    }
  }, []);
  useEffect(() => {
    loadSeq.current++;
    setNotes({});
    setAuthorized(null);
    setReports([]);
    setAlerts([]);
    setWarning(null);
    setError(null);
    setFollowUp(null);
    if (userId) void load();
  }, [userId, load]);

  if (signedIn && authorized === null && !error) return <div className="p-6 text-sm text-muted-foreground">{t("Checking access…", "جارٍ التحقق من الصلاحية…")}</div>;
  if (signedIn && authorized === null && error) {
    return <div className="p-6 space-y-2"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert><Button size="sm" onClick={() => void load()}>{t("Retry", "إعادة المحاولة")}</Button></div>;
  }
  if (!signedIn || authorized === false) return <div className="p-6"><Alert><AlertDescription>{t("Reviewers only.", "للمراجعين فقط.")}</AlertDescription></Alert></div>;

  async function decide(id: string, d: Decision) {
    if (busy || followUp) return; // finish the open follow-up first
    if (d === "spam" && !window.confirm(t("Confirm spam/fake? This bans the reporter and hides all their reports (nothing is deleted).", "تأكيد أنه مزيف؟ سيتم حظر المُبلّغ وإخفاء كل تقاريره (لن يُحذف شيء)."))) return;
    setBusy(id);
    try {
      const r = await moderateReport(id, d, notes[id]);
      if (!r.success) return setError(r.error || "Failed");
      await load(); // a spam ban hides several reports and can change divergence alerts
      const left = r.pending_recompute?.map((x) => `${x.subject_type}:${x.subject_key}`) ?? [];
      setFollowUp(left.length || r.more_spam_reports ? { reporterId: r.more_spam_reports ? r.reporter_id : undefined, pending: r.pending_recompute ?? [] } : null);
      setWarning(left.length || r.more_spam_reports
        ? t(`Still to recompute: ${left.join(", ") || "—"}${r.more_spam_reports ? ". This reporter has more reports to hide." : ""}`, `ما زال يحتاج إعادة حساب: ${left.join("، ") || "—"}${r.more_spam_reports ? ". لدى هذا المُبلّغ تقارير أخرى للإخفاء." : ""}`)
        : null);
    } catch {
      setError("Failed");
    } finally {
      setBusy(null);
    }
  }

  /** Drains a ban sweep and leftover recomputes. Progress is saved after every step, so nothing is lost on failure. */
  async function continueFollowUp() {
    if (!followUp || busy) return;
    setBusy("follow-up");
    setError(null);
    const key = (p: { subject_type: SubjectType; subject_key: string }) => `${p.subject_type}:${p.subject_key}`;
    let reporterId = followUp.reporterId;
    let pending = [...followUp.pending];
    const save = () => {
      const left = pending.map(key);
      setFollowUp(reporterId || left.length ? { reporterId, pending } : null);
      setWarning(reporterId || left.length ? t(`Still to do: ${left.join(", ") || "—"}${reporterId ? ". More reports to hide." : ""}`, `ما زال مطلوبًا: ${left.join("، ") || "—"}${reporterId ? ". تقارير أخرى للإخفاء." : ""}`) : t("Done.", "تم."));
    };
    try {
      if (reporterId) {
        const s = await sweepBanned(reporterId);
        if (!s.success) return setError(s.error || "Failed");
        const seen = new Set(pending.map(key));
        for (const p of s.pending_recompute ?? []) { const k = key(p); if (!seen.has(k)) { seen.add(k); pending.push(p); } }
        if (!s.more_spam_reports) reporterId = undefined;
        save();
      }
      for (const p of pending.slice(0, 5)) {
        const r = await recomputeSubject(p.subject_type, p.subject_key);
        if (!r.success) return setError(r.error || "Failed");
        pending = pending.filter((x) => key(x) !== key(p));
        save();
      }
      save();
      await load();
    } catch {
      setError("Failed");
    } finally {
      save();
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-semibold">{t("Mood report moderation", "مراجعة تقارير المزاج")}</h1><Button size="sm" variant="outline" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button></div>
      <p className="text-xs text-muted-foreground">{t("Mark outlier hides a report from the score without lowering the reporter's credibility (it may be a rare real reaction). Only confirmed spam/fake lowers credibility.", "تمييز كقيمة شاذة يخفي التقرير من النتيجة دون خفض مصداقية المُبلّغ (قد يكون تفاعلًا نادرًا حقيقيًا). فقط المزيف المؤكد يخفض المصداقية.")}</p>
      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : null}
      {warning ? (
        <Alert><AlertDescription className="space-y-2"><p>{warning}</p>
          {followUp ? (
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void continueFollowUp()}>{t("Continue", "متابعة")}</Button>
          ) : null}
        </AlertDescription></Alert>
      ) : null}
      {alerts.length ? (
        <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4" />{t("Research vs community divergence (> 2 points)", "تباعد البحث عن المجتمع (> ٢ نقطة)")}</CardTitle></CardHeader>
          <CardContent><ul className="space-y-1 text-sm">{alerts.map((a) => <li key={a.$id}>{a.subject_key} · {t(...moodLabel(a.mood))} · {t("research", "بحث")} {a.research_score ?? "—"} · {a.community_reports ?? 0} {t("reports", "تقارير")} · {a.hidden_outliers ?? 0} {t("hidden outliers", "قيم شاذة مخفية")}</li>)}</ul></CardContent></Card>
      ) : null}
      {!reports.length && !error ? <p className="text-sm text-muted-foreground">{t("Queue is empty.", "قائمة الانتظار فارغة.")}</p> : null}
      {reports.map((r) => (
        <Card key={r.$id} className={r.priority_rank >= 3 ? "border-destructive" : ""}>
          <CardContent className="space-y-2 p-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">{r.subject_type}</Badge><span className="font-medium">{r.subject_key}</span>
              {(r.flags || []).map((f) => <Badge key={f} variant={f === "self_harm" ? "destructive" : "secondary"}>{f}</Badge>)}
              <span className="text-muted-foreground">{new Date(r.$createdAt).toLocaleString()}</span>
            </div>
            {r.flags?.includes("self_harm") ? <p className="text-destructive font-medium">{t("Self-harm language: crisis resources were shown to the reporter. Follow the escalation steps in docs/MOOD_INDICATOR.md.", "لغة إيذاء النفس: عُرضت موارد الأزمات على المُبلّغ. اتبع خطوات التصعيد.")}</p> : null}
            <p>{t("Dose", "الجرعة")}: {r.dose} · {r.duration_days} {t("days", "يوم")} · {r.age_band} · {r.sex} · {t("credibility", "المصداقية")} {r.reporter_credibility}</p>
            <p>{MOODS.map((m) => `${t(...moodLabel(m))}: ${r[`score_${m}`]}`).join(" · ")}</p>
            {r.free_text ? <p className="rounded bg-muted p-2 whitespace-pre-wrap">{r.free_text}</p> : null}
            <Input placeholder={t("Note for the audit log (optional)", "ملاحظة لسجل التدقيق (اختياري)")} maxLength={500} value={notes[r.$id] || ""} onChange={(e) => setNotes({ ...notes, [r.$id]: e.target.value })} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={busy !== null || followUp !== null} onClick={() => void decide(r.$id, "approve")}>{t("Approve", "اعتماد")}</Button>
              <Button size="sm" variant="outline" disabled={busy !== null || followUp !== null} onClick={() => void decide(r.$id, "reject")}>{t("Reject", "رفض")}</Button>
              <Button size="sm" variant="outline" disabled={busy !== null || followUp !== null} onClick={() => void decide(r.$id, "outlier")}>{t("Mark outlier", "قيمة شاذة")}</Button>
              <Button size="sm" variant="destructive" disabled={busy !== null || followUp !== null} onClick={() => void decide(r.$id, "spam")}>{t("Spam / ban reporter", "مزيف / حظر المُبلّغ")}</Button>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
