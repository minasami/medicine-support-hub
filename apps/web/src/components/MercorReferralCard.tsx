import { ExternalLink } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import { resolveMercorReferralUrl } from "@/lib/mercor-referral";

/** Opt-in referral card for pharmacy/pharmacist users. Hidden unless VITE_MERCOR_REFERRAL_URL is a valid Mercor https link. */
export default function MercorReferralCard() {
  const { t } = useLanguage();
  const href = resolveMercorReferralUrl(import.meta.env.VITE_MERCOR_REFERRAL_URL as string | undefined);
  if (!href) return null;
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
          <ExternalLink className="h-4 w-4" />
        </a>
        <p className="text-xs text-muted-foreground">
          {t(
            "MedS Hub may earn a referral reward from Mercor if you join through this link. Not affiliated with or endorsed by Mercor.",
            "قد تحصل MedS Hub على مكافأة إحالة من Mercor إذا انضممت عبر هذا الرابط. لسنا تابعين لـ Mercor ولا معتمدين منها.",
          )}
        </p>
      </CardContent>
    </Card>
  );
}
