import { BuildingComplex, Check, QrCode, ShieldCheck } from "lucide-react";
import { usePageSeo } from "@/components/route-seo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/lib/i18n";
import {
  COMPANY_LISTING_STARTER_PLAN,
  formatListingCount,
  formatListingMoney,
} from "@/lib/company-listing-pricing";

export default function IndustryPricing() {
  const { t, language } = useLanguage();
  const plan = COMPANY_LISTING_STARTER_PLAN;
  const setup = formatListingMoney(plan.setupFeeEgp, language);
  const monthly = formatListingMoney(plan.monthlyFeeEgp, language);
  const products = formatListingCount(plan.productLimit, language);
  const months = formatListingCount(plan.priceLockMonths, language);

  usePageSeo({
    title: "Company Listing Pricing | Medicine Support Hub",
    description: `Starter company listing: ${formatListingMoney(plan.setupFeeEgp)} one-time setup and ${formatListingMoney(plan.monthlyFeeEgp)} per month for up to ${plan.productLimit} products. Prices exclude VAT and stay locked for ${plan.priceLockMonths} months. No online payment.`,
    keywords: "company listing pricing, pharmaceutical company page, product QR codes, Egypt",
    canonicalPath: "/industry/pricing",
  });

  const included = [
    t("Company page", "صفحة الشركة"),
    t("Product pages", "صفحات المنتجات"),
    t("A QR code on each product page", "رمز QR لكل صفحة منتج"),
    t("Company workspace", "مساحة عمل الشركة"),
    t("Bulk QR codes", "رموز QR بالجملة"),
    t("CSV product import", "استيراد المنتجات من ملف CSV"),
    t("Admin review before publication", "مراجعة الإدارة قبل النشر"),
  ];

  return (
    <main className="container mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm font-semibold uppercase tracking-wide text-primary">
        {t("Company listings", "إدراج الشركات")}
      </p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight md:text-4xl">
        {t("Company listing pricing", "أسعار إدراج الشركات")}
      </h1>
      <p className="mt-4 max-w-3xl text-base leading-7 text-muted-foreground">
        {t(
          "The starter plan covers a verified company page, product pages, and the company workspace. An administrator records the subscription after approval. This page is not a checkout.",
          "تشمل خطة البداية صفحة شركة موثّقة وصفحات المنتجات ومساحة عمل الشركة. يسجّل المسؤول الاشتراك بعد الاعتماد. هذه الصفحة ليست صفحة دفع.",
        )}
      </p>

      <Card className="mt-8 border-primary/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-2xl">
            <BuildingComplex className="h-6 w-6 text-primary" />
            {t("Starter", "البداية")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-3xl font-bold">{setup}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("One-time setup", "رسوم إعداد لمرة واحدة")}
              </p>
            </div>
            <div>
              <p className="text-3xl font-bold">{monthly}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Per month", "شهريًا")}
              </p>
            </div>
          </div>
          <ul className="space-y-2 text-sm">
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 text-primary" />
              <span>
                {t(`Price locked for ${months} months`, `السعر ثابت لمدة ${months} شهرًا`)}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <QrCode className="mt-0.5 h-4 w-4 text-primary" />
              <span>{t(`Up to ${products} products`, `حتى ${products} منتجًا`)}</span>
            </li>
            {plan.vatExcluded && (
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 text-primary" />
                <span>{t("Prices exclude VAT", "الأسعار لا تشمل ضريبة القيمة المضافة")}</span>
              </li>
            )}
          </ul>
          <div>
            <h2 className="text-lg font-semibold">{t("What's included", "ما الذي يشمله السعر")}</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {included.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 text-primary" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <a href="/industry#participate">
                {t("Claim your company", "اطلب توثيق شركتك")}
              </a>
            </Button>
            <Button variant="outline" asChild>
              <a href="/industry/opportunities">
                {t("Industry opportunities", "فرص الصناعة")}
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>

      <p className="mt-6 text-sm leading-6 text-muted-foreground">
        {t(
          "An administrator records the subscription and invoices after the company is approved. Marking an invoice paid does not grant a role, raise the product limit, or mean Medicine Support Hub endorses a product.",
          "يسجّل المسؤول الاشتراك والفواتير بعد اعتماد الشركة. تعليم الفاتورة مدفوعة لا يمنح دورًا ولا يرفع حد المنتجات ولا يعني أن منصة دعم الدواء تعتمد المنتج.",
        )}
      </p>
    </main>
  );
}
