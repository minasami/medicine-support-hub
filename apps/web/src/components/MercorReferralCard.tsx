import { ExternalLink } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { getMercorReferralUrl } from "@/lib/mercor-referral";

/** Referral card for pharmacy users. Uses VITE_MERCOR_REFERRAL_URL if valid, else the built-in default link. */
export default function MercorReferralCard() {
  const { t } = useLanguage();
  const href = getMercorReferralUrl(import.meta.env.VITE_MERCOR_REFERRAL_URL as string | undefined);
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>{t("Earn with your pharmacy expertise", "اكسب من خبرتك الصيدلانية")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          {t(
            "Mercor hires experts for paid AI-training projects. Availability varies by country and role.",
            "توظّف Mercor خبراء لمشروعات مدفوعة لتدريب الذكاء الاصطناعي. يختلف التوفر حسب الدولة والدور.",
          )}
        </p>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="inline-flex items-center gap-1 font-medium text-primary underline"
        >
          {t("Learn more on Mercor", "اعرف المزيد على Mercor")}
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">{t(" (opens in a new tab)", " (يفتح في علامة تبويب جديدة)")}</span>
        </a>
        <p className="text-xs text-muted-foreground">
          {t(
            "MedS Hub may earn a referral reward from Mercor if you join and work through this link. Not affiliated with or endorsed by Mercor.",
            "قد تحصل MedS Hub على مكافأة إحالة من Mercor إذا انضممت وعملت عبر هذا الرابط. لسنا تابعين لـ Mercor ولا معتمدين منها.",
          )}
        </p>
      </CardContent>
    </Card>
  );
}
