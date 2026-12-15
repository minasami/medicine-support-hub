/**
 * /r/:code - the link an affiliate shares.
 *
 * It has no job beyond remembering the code: it stores it for 90 days (a cookie for the signup forms that post
 * back, and local storage for the ones that do not) and points the visitor at the two things a referral can
 * actually earn on - claiming a supplier company, or signing up as an employer. Nothing here attributes anything
 * by itself: attribution happens later, on the company's own action, through /v2/affiliate/attribute.
 */
import { useEffect, useState } from "react";
import { Link, useRoute } from "wouter";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";

const CODE_RE = /^[A-Za-z0-9]{4,16}$/;
const NINETY_DAYS = 90 * 24 * 60 * 60;

export default function ReferralLanding() {
  const { t } = useLanguage();
  const [, params] = useRoute("/r/:code");
  const raw = (params as { code?: string } | null)?.code ?? "";
  const code = raw.toUpperCase();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!CODE_RE.test(code)) return;
    try { window.localStorage.setItem("msh_referral_code", code); } catch { /* private mode */ }
    document.cookie = `msh_ref=${encodeURIComponent(code)}; max-age=${NINETY_DAYS}; path=/; samesite=lax`;
    setSaved(true);
  }, [code]);

  return (
    <div className="container mx-auto max-w-2xl space-y-6 px-4 py-10">
      <Card>
        <CardHeader>
          <CardTitle>{t("Referral link", "رابط ترشيح")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {!CODE_RE.test(code) ? (
            <p className="text-muted-foreground">{t("That referral code is not valid.", "كود الترشيح غير صالح.")}</p>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <span>{t("Your code", "كودك")}</span>
                <Badge className="text-base">{code}</Badge>
                {saved && <span className="text-xs text-muted-foreground">{t("saved for 90 days", "محفوظ ٩٠ يوماً")}</span>}
              </div>
              <p className="text-muted-foreground">
                {t("A referral earns money only when it brings a paying supplier or employer. Pharmacies use MedS Hub free, so referring a pharmacy earns nothing.",
                   "الترشيح يدرّ ربحاً فقط عندما يجلب مورداً أو صاحب عمل يدفع. الصيدليات تستخدم ميدس هب مجاناً، لذا ترشيح صيدلية لا يدرّ شيئاً.")}
              </p>
              <div className="flex flex-wrap gap-3">
                <Link href="/b2b/register" className="underline">
                  {t("Register a supplier company", "سجّل شركة مورد")}
                </Link>
                <Link href="/jobs/employers" className="underline">
                  {t("Hire on MedS Hub Jobs", "وظّف عبر ميدس هب جوبز")}
                </Link>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
