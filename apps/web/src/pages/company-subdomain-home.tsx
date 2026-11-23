import { lazy } from "react";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { useCompanySubdomain } from "@/lib/company-subdomain-context";
import { canonicalPublicUrl } from "@/lib/public-site";

const EntityDetail = lazy(() => import("@/pages/entity-detail"));
const EvaPharmaCompanyPage = lazy(() => import("@/pages/eva-pharma-company"));

function SubdomainLoading() {
  const { t } = useLanguage();
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <div
        className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent"
        aria-hidden
      />
      <p className="text-sm font-medium text-foreground">
        {t("Loading company profile…", "جار تحميل ملف الشركة…")}
      </p>
    </div>
  );
}

function CompanyNotFound({ label }: { label: string }) {
  const { t } = useLanguage();
  const directoryUrl = canonicalPublicUrl("/companies");
  const apexUrl = canonicalPublicUrl("/");
  usePageSeo({
    title: t("Company not found | Medicine Support Hub", "الشركة غير موجودة | منصة دعم الدواء"),
    description: t(
      "This company subdomain is not in the Medicine Support Hub directory.",
      "نطاق الشركة الفرعي هذا غير موجود في دليل منصة دعم الدواء.",
    ),
    canonicalPath: "/companies",
    robots: "noindex,nofollow,noarchive",
  });
  return (
    <main className="container mx-auto max-w-xl px-4 py-16 text-center space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">
        {t("Company not found", "الشركة غير موجودة")}
      </h1>
      <p className="text-sm text-muted-foreground leading-relaxed">
        {t(
          `“${label}” is not a published company on Medicine Support Hub.`,
          `«${label}» ليست شركة منشورة على منصة دعم الدواء.`,
        )}
      </p>
      <p className="flex flex-col items-center gap-3 text-sm">
        <a className="text-emerald-700 underline underline-offset-2" href={directoryUrl}>
          {t("Browse the company directory", "تصفح دليل الشركات")}
        </a>
        <a className="text-muted-foreground underline underline-offset-2" href={apexUrl}>
          {t("Go to medicinesupport.app", "الانتقال إلى medicinesupport.app")}
        </a>
      </p>
    </main>
  );
}

/**
 * Root route on a company subdomain: existing company page, or a friendly miss.
 * Other paths keep the normal SPA routes so in-site links keep working.
 */
export default function CompanySubdomainHome() {
  const state = useCompanySubdomain();
  if (state.status === "pending" || state.status === "idle") return <SubdomainLoading />;
  if (state.status === "not-found") return <CompanyNotFound label={state.label} />;
  if (state.status !== "resolved") return null;
  if (state.slug === "eva-pharma") return <EvaPharmaCompanyPage />;
  return <EntityDetail />;
}

