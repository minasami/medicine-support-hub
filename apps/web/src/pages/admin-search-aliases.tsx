import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { CircleExclamationPoint, ArrowLeft, Check, Download, LoaderCircle, RefreshCw, ShieldExclamationPoint, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { useRole } from "@/lib/role";
import { isPlatformAdminUser } from "@/lib/platform-admin";
import { account } from "@/lib/appwrite";
import seed from "@/data/search-aliases.seed.json";
import { searchAliasApiUrl, searchAliasesEnabled } from "@/lib/search-aliases/flags";
import { listQueue, reviewAlias } from "@/lib/search-aliases/api";
import type { AliasStatus, SearchAlias } from "@/lib/search-aliases/types";

/** Moderation queue for search aliases. Visible to platform admins and pharmacists only. */
export default function AdminSearchAliasesPage() {
  const { t } = useLanguage();
  const { session, profile } = usePatientAuth();
  const { user, role } = useRole();
  const isAdmin = isPlatformAdminUser({
    email: session?.user?.email || (user as { username?: string } | null)?.username || null,
    profileRole: profile?.role || (user as { role?: string } | null)?.role || null,
  });
  const canReview = isAdmin || role === "PHARMACIST" || String(profile?.role || "").toLowerCase() === "pharmacist";
  const live = searchAliasesEnabled() && Boolean(searchAliasApiUrl());
  const [status, setStatus] = useState<AliasStatus>("pending_review");
  const [entries, setEntries] = useState<SearchAlias[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    if (!live) {
      // Flag off: show the bundled seed list read-only so it can be reviewed before enabling.
      setEntries((seed.entries as SearchAlias[]).filter(e => e.status === status));
      return;
    }
    setLoading(true);
    try {
      const { jwt } = await account.createJWT();
      setEntries((await listQueue(jwt, status)) || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [live, status]);

  useEffect(() => { if (canReview) void load(); }, [canReview, load]);

  const decide = async (e: SearchAlias, decision: "approved" | "rejected" | "revert") => {
    if (!live) return;
    setBusy(e.id);
    setError(null);
    try {
      const { jwt } = await account.createJWT();
      const targets = edits[e.id]?.split(",").map(s => s.trim()).filter(Boolean);
      await reviewAlias(jwt, e.id, decision, targets?.length ? { targets } : undefined);
      setEntries(list => list.filter(x => x.id !== e.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed");
    } finally {
      setBusy(null);
    }
  };

  const exportApproved = () => {
    const approved = entries.filter(e => e.status === "approved" || e.status === "auto_approved");
    const blob = new Blob([JSON.stringify({ version: 1, entries: approved }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "search-aliases.approved.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!canReview) {
    return (
      <main className="container mx-auto max-w-xl px-4 py-10">
        <Alert variant="destructive">
          <ShieldExclamationPoint className="h-4 w-4" />
          <AlertDescription>{t("Only pharmacists and admins can review search aliases.", "مراجعة الأسماء البديلة للبحث متاحة للصيادلة والمشرفين فقط.")}</AlertDescription>
        </Alert>
      </main>
    );
  }

  return (
    <main className="container mx-auto max-w-4xl px-4 py-6">
      <div className="mb-4 flex items-center gap-2">
        <Link href="/admin"><Button variant="ghost" size="sm"><ArrowLeft className="h-4 w-4 rtl:rotate-180" /></Button></Link>
        <h1 className="text-xl font-bold">{t("Search aliases: review queue", "الأسماء البديلة للبحث: قائمة المراجعة")}</h1>
      </div>
      {!live ? (
        <Alert className="mb-4">
          <CircleExclamationPoint className="h-4 w-4" />
          <AlertDescription>
            {t(
              "Collaborative aliases are OFF. You are viewing the bundled seed list (read-only). Nothing here affects search until the feature is enabled and you approve entries.",
              "الأسماء البديلة التشاركية مُعطّلة. تعرض هذه الصفحة القائمة المبدئية المضمّنة (للقراءة فقط). لا يؤثر أي شيء هنا على البحث حتى يتم تفعيل الميزة والموافقة على العناصر.",
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <Alert variant="destructive" className="mb-3"><AlertDescription>{error}</AlertDescription></Alert> : null}
      <div className="mb-3 flex flex-wrap gap-2">
        {(["pending_review", "auto_approved", "demoted", "approved", "rejected"] as AliasStatus[]).map(s => (
          <Button key={s} size="sm" variant={s === status ? "default" : "outline"} onClick={() => setStatus(s)}>
            {s === "pending_review" ? t("Pending", "قيد المراجعة")
              : s === "auto_approved" ? t("Auto-approved", "مقبول تلقائيًا")
              : s === "demoted" ? t("Auto-demoted", "مُستبعد تلقائيًا")
              : s === "approved" ? t("Approved", "مقبول") : t("Rejected", "مرفوض")}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={() => void load()}><RefreshCw className="h-4 w-4" /></Button>
        {status === "approved" || status === "auto_approved" ? (
          <Button size="sm" variant="outline" onClick={exportApproved}><Download className="me-1 h-4 w-4" />{t("Export approved", "تصدير المقبول")}</Button>
        ) : null}
      </div>
      {loading ? <LoaderCircle className="h-5 w-5 animate-spin" /> : null}
      <div className="grid gap-3">
        {entries.map(e => (
          <Card key={e.id}>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <span dir="auto">{e.aliases.join(" · ")}</span>
                <span aria-hidden className="text-muted-foreground">→</span>
                <span dir="ltr">{e.targets.join(", ")}</span>
                <Badge variant="secondary">{e.kind}</Badge>
                <Badge variant="outline">{e.source}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {e.note ? <p className="text-muted-foreground" dir="auto">{e.note}</p> : null}
              {e.evidence ? (
                <p className="text-muted-foreground">{t("Distinct users", "مستخدمون مختلفون")}: {e.evidence.distinctUsers ?? "-"}</p>
              ) : null}
              {e.reviewedBy === "system" && e.reviewedAt ? (
                <p className="text-muted-foreground">
                  {t("Decided automatically on", "قرار تلقائي بتاريخ")} <bdi dir="ltr">{e.reviewedAt.slice(0, 10)}</bdi>
                </p>
              ) : null}
              {status === "auto_approved" ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!live || busy === e.id} onClick={() => void decide(e, "approved")}>
                    <Check className="me-1 h-4 w-4" />{t("Confirm", "تأكيد")}
                  </Button>
                  <Button size="sm" variant="outline" disabled={!live || busy === e.id} onClick={() => void decide(e, "revert")}>
                    {t("Revert to review", "إرجاع للمراجعة")}
                  </Button>
                  <Button size="sm" variant="destructive" disabled={!live || busy === e.id} onClick={() => void decide(e, "rejected")}>
                    <X className="me-1 h-4 w-4" />{t("Reject", "رفض")}
                  </Button>
                </div>
              ) : null}
              {status === "pending_review" || status === "demoted" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="max-w-xs"
                    dir="ltr"
                    disabled={!live}
                    placeholder={t("Edit targets (comma separated)", "تعديل الأهداف (مفصولة بفواصل)")}
                    value={edits[e.id] ?? ""}
                    onChange={ev => setEdits(m => ({ ...m, [e.id]: ev.target.value }))}
                  />
                  <Button size="sm" disabled={!live || busy === e.id} onClick={() => void decide(e, "approved")}>
                    <Check className="me-1 h-4 w-4" />{t("Approve", "موافقة")}
                  </Button>
                  <Button size="sm" variant="destructive" disabled={!live || busy === e.id} onClick={() => void decide(e, "rejected")}>
                    <X className="me-1 h-4 w-4" />{t("Reject", "رفض")}
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
        {!loading && entries.length === 0 ? <p className="text-sm text-muted-foreground">{t("Nothing here.", "لا يوجد شيء هنا.")}</p> : null}
      </div>
    </main>
  );
}
