/**
 * Company Workspace — thin shell that unifies existing company surfaces.
 *
 * Integrity rules:
 * - Reuses CompanyProfileUpdateForm, CompanyTeamInvite, MedicineDataContributionHub,
 *   CompanyDistributionManager, and the careers board (temporarily /careers-ai while /jobs is unavailable).
 * - Does not invent new tables or dual publish paths for vacancies.
 * - Membership comes from the Appwrite company team created with companyBillingTeamId.
 * - Hierarchy uses company-role-hierarchy + company-team-data as already defined.
 */
import { useEffect, useMemo, useState } from "react";
import {
  BriefcaseBusiness,
  BuildingComplex,
  Database,
  MapPin,
  Receipt,
  Users,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePageSeo } from "@/components/route-seo";
import { useLanguage } from "@/lib/i18n";
import { usePatientAuth } from "@/lib/patient-auth";
import { b2bPilotEnabled } from "@/lib/b2b/flags";
import { COMPANY_B2B_PATH } from "@/lib/b2b/nav";
import { MedicineDataContributionHub } from "@/components/medicine-data-contribution-hub";
import { CompanyBillingPanel } from "@/components/company-billing-panel";
import { CompanyProductListing } from "@/components/company-product-listing";
import { CompanyProductQrPanel } from "@/components/company-product-qr-panel";
import { CompanyDistributionManager } from "@/components/company-distribution-manager";
import type { CompanyOrgRole } from "@/lib/company-role-hierarchy";
import {
  findTeamMembershipForEmail,
  listCompanyTeamMembers,
} from "@/lib/company-team-data";
import { listOrganizationMembersAction } from "@/lib/company-claim-server";
import { loadProvisionedCompanyWorkspace } from "@/lib/company-workspace-aws";
import {
  canManageOrganizationMembers,
  countActiveOrganizationMembers,
} from "@/lib/organization-member-controls";

type Membership = { organization_id: string; role: string };
type Company = {
  id: string;
  organization_id: string;
  company_slug: string;
  display_name: string;
  verification_status: string;
  is_public: boolean;
  role: string;
};

type TabId = "profile" | "team" | "medicines" | "distribution" | "jobs" | "billing";

const TABS: { id: TabId; labelEn: string; labelAr: string; icon: React.ElementType }[] = [
  { id: "profile", labelEn: "Profile", labelAr: "الملف", icon: BuildingComplex },
  { id: "team", labelEn: "Team", labelAr: "الفريق", icon: Users },
  { id: "medicines", labelEn: "Medicines", labelAr: "الأدوية", icon: Database },
  { id: "distribution", labelEn: "Distribution", labelAr: "التوزيع", icon: MapPin },
  { id: "jobs", labelEn: "Jobs", labelAr: "الوظائف", icon: BriefcaseBusiness },
  { id: "billing", labelEn: "Billing", labelAr: "الفواتير", icon: Receipt },
];

function mapOrgRoleToCompanyRole(role: string | undefined): CompanyOrgRole {
  const r = (role || "").toLowerCase();
  if (r.includes("ceo") || r === "owner" || r === "admin") return "company_ceo";
  if (r.includes("product")) return "product_manager";
  if (r.includes("line")) return "line_manager";
  if (r.includes("rep") || r.includes("member")) return "company_rep";
  return "company_rep";
}

/** A plain, honest placeholder for a tab whose save path is not on the AWS API yet. */
function ComingOnAws({ title, body }: { title: string; body: string }) {
  return (
    <div className="space-y-2 rounded-2xl border border-amber-500/40 bg-amber-50/70 p-5 dark:bg-amber-950/30">
      <h3 className="text-sm font-bold text-foreground">{title}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{body}</p>
    </div>
  );
}

export default function CompanyWorkspace() {
  const { t } = useLanguage();
  const { session, isAuthenticated } = usePatientAuth();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [tab, setTab] = useState<TabId>("profile");
  const [actorRole, setActorRole] = useState<CompanyOrgRole>("company_rep");
  const [teamCount, setTeamCount] = useState(0);
  const openJobsCount = 0;

  usePageSeo({
    title: "Company Workspace | MedS Hub",
    description:
      "Manage verified company profile, organization hierarchy, medicine contributions, distribution availability, and vacancies in one place.",
    keywords:
      "pharma company workspace, medicine contributions, recruitment hierarchy Egypt",
    canonicalPath: "/company-workspace",
  });

  useEffect(() => {
    async function load() {
      setLoading(true);
      setError(null);
      try {
        if (!isAuthenticated || !session?.user?.id) {
          setMemberships([]);
          setCompanies([]);
          return;
        }
        const email = (session.user.email || "").toLowerCase();

        const provisioned = await loadProvisionedCompanyWorkspace();
        const memberRows: Membership[] = provisioned.available ? provisioned.memberships : [];
        const managed: Company[] = provisioned.available ? provisioned.companies : [];
        if (!provisioned.available) {
          setError(t("Company workspace is not available yet.", "مساحة عمل الشركة غير متاحة بعد."));
        }

        setMemberships(memberRows);
        setCompanies(managed);

        const first = managed[0];
        const orgId = first?.organization_id || "";
        setSelectedOrgId((prev) => prev || orgId);

        const activeCompany =
          managed.find((c) => c.organization_id === (orgId || first?.organization_id)) ||
          first;

        if (activeCompany) {
          const membership = memberRows.find(
            (m) => m.organization_id === activeCompany.organization_id,
          );
          let role = mapOrgRoleToCompanyRole(membership?.role);

          // Prefer Appwrite / local hierarchy membership when present
          if (email) {
            const teamMember = await findTeamMembershipForEmail(
              email,
              activeCompany.company_slug,
            );
            if (teamMember?.role) role = teamMember.role;
          }
          setActorRole(role);

          // Count active organization members when the caller may list them
          // (company admins); otherwise fall back to the legacy invite list.
          let counted = false;
          if (canManageOrganizationMembers({ role: membership?.role ?? activeCompany.role })) {
            try {
              const rows = await listOrganizationMembersAction(activeCompany.organization_id);
              setTeamCount(countActiveOrganizationMembers(rows));
              counted = true;
            } catch {
              counted = false;
            }
          }
          if (!counted) {
            const { members } = await listCompanyTeamMembers({
              companySlug: activeCompany.company_slug,
              limit: 100,
            });
            setTeamCount(members.filter((m) => m.status === "active").length);
          }
        }
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : t("Could not load company workspace.", "تعذر تحميل مساحة عمل الشركة."),
        );
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [isAuthenticated, session?.user?.id, session?.access_token]);

  const selectedCompany = useMemo(
    () =>
      companies.find((c) => c.organization_id === selectedOrgId) || companies[0] || null,
    [companies, selectedOrgId],
  );

  const managedForHub = useMemo(
    () =>
      companies.map((c) => ({
        id: c.id,
        organization_id: c.organization_id,
        display_name: c.display_name,
      })),
    [companies],
  );

  if (!isAuthenticated) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-12">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              {t("Company Workspace", "مساحة عمل الشركة")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground">
              {t(
                "Sign in with a verified company account to manage profile, team hierarchy, medicines, distribution, and vacancies.",
                "سجل الدخول بحساب شركة موثق لإدارة الملف والهيكل والأدوية والتوزيع والوظائف.",
              )}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild>
                <a href="/account?next=%2Fcompany-workspace">
                  {t("Sign in", "تسجيل الدخول")}
                </a>
              </Button>
              <Button variant="outline" asChild>
                <a href="/industry">
                  {t("Register as company representative", "التسجيل كممثل شركة")}
                </a>
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="container mx-auto max-w-5xl px-4 py-12">
        <p className="text-sm text-muted-foreground">
          {t("Loading company workspace…", "جاري تحميل مساحة عمل الشركة…")}
        </p>
      </main>
    );
  }

  if (!selectedCompany) {
    return (
      <main className="container mx-auto max-w-3xl px-4 py-12">
        <Card className="border-dashed">
          <CardHeader>
            <CardTitle>
              {t("No verified company membership yet", "لا توجد عضوية شركة موثقة بعد")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground">
              {t(
                "Claim your company on the industry portal. After admin approval and organization membership, this workspace unlocks profile, team hierarchy, medicine contributions, distribution, and vacancy posting — using the same systems already live on the platform.",
                "اطلب المطالبة بشركتك من بوابة الصناعة. بعد موافقة الإدارة وعضوية المنظمة، تُفتح هذه المساحة للملف والهيكل والمساهمات والتوزيع ونشر الوظائف — بنفس الأنظمة الحالية على المنصة.",
              )}
            </p>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <div className="flex flex-wrap gap-3">
              <Button asChild>
                <a href="/industry">
                  {t("Go to industry registration", "الذهاب لتسجيل الصناعة")}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </a>
              </Button>
              <Button variant="outline" asChild>
                <a href="/careers-ai">{t("Browse AI careers (temporary)", "تصفح الوظائف بالذكاء الاصطناعي (مؤقت)")}</a>
              </Button>
            </div>
          </CardContent>
        </Card>
      </main>
    );
  }


  return (
    <main className="container mx-auto max-w-6xl px-4 py-8">
      <Button asChild variant="outline" className="mb-4">
        <a href="/industry/eptts">{t("EPTTS CSV workshop", "ورشة ملفات التتبع الدوائي CSV")}</a>
      </Button>
      <header className="mb-6 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-primary">
              {t("Verified company workspace", "مساحة عمل الشركة الموثقة")}
            </p>
            <h1 className="mt-1 text-3xl font-bold tracking-tight">
              {selectedCompany.display_name}
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              {t(
                "One place to update your official profile, invite line managers, contribute medicines, publish availability, and post vacancies. All actions use the governed systems already running on MedS Hub.",
                "مكان واحد لتحديث الملف الرسمي ودعوة مديري الخطوط والمساهمة بالأدوية ونشر التوافر والوظائف. كل الإجراءات تستخدم الأنظمة المنضبطة القائمة على منصة دعم الدواء.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">{selectedCompany.company_slug}</Badge>
            <Badge>{t("Verified", "موثقة")}</Badge>
            <Badge variant="secondary">{actorRole.replaceAll("_", " ")}</Badge>
          </div>
        </div>

        {companies.length > 1 && (
          <div className="max-w-sm">
            <label className="text-xs font-semibold text-muted-foreground">
              {t("Active company", "الشركة النشطة")}
            </label>
            <select
              className="mt-1 h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={selectedCompany.organization_id}
              onChange={(e) => setSelectedOrgId(e.target.value)}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.organization_id}>
                  {c.display_name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Metric
            label={t("Team members", "أعضاء الفريق")}
            value={teamCount}
          />
          <Metric
            label={t("Open vacancies", "وظائف مفتوحة")}
            value={openJobsCount}
          />
          <Metric
            label={t("Memberships", "العضويات")}
            value={memberships.length}
          />
        </div>
      </header>

      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <nav className="mb-6 flex flex-wrap gap-2 border-b pb-3">
        {TABS.map(({ id, labelEn, labelAr, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition ${
              tab === id
                ? "bg-primary text-primary-foreground"
                : "border hover:bg-muted"
            }`}
          >
            <Icon className="h-4 w-4" />
            {t(labelEn, labelAr)}
          </button>
        ))}
        {b2bPilotEnabled() ? (
          <a
            href={COMPANY_B2B_PATH}
            className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition hover:bg-muted"
          >
            {t("Company order requests", "طلبات توريد الشركة")}
          </a>
        ) : null}
      </nav>

      <section className="space-y-6">
        {tab === "profile" && (
          <ComingOnAws
            title={t("Profile editing is moving to the new API", "تعديل الملف جارٍ نقله إلى الواجهة الجديدة")}
            body={t(
              "The company profile is read from the new API, but saving still goes through the retired Appwrite function, so this form is switched off rather than left to fail. Nothing you type would be saved.",
              "يُقرأ ملف الشركة من الواجهة الجديدة، لكن الحفظ ما زال يمر عبر خدمة Appwrite المتوقفة، لذلك النموذج متوقف بدل أن يفشل. أي شيء تكتبه لن يُحفظ.",
            )}
          />
        )}

        {tab === "team" && (
          <ComingOnAws
            title={t("Team management is moving to the new API", "إدارة الفريق جارٍ نقلها إلى الواجهة الجديدة")}
            body={t(
              "Inviting teammates and the member controls still call the retired Appwrite function, so they are switched off rather than left to fail. The API behind them is written and will be wired next.",
              "دعوة أعضاء الفريق وأدوات العضوية ما زالت تستدعي خدمة Appwrite المتوقفة، لذلك أُوقفت بدل أن تفشل. الواجهة البرمجية خلفها جاهزة وسيتم ربطها.",
            )}
          />
        )}

        {tab === "medicines" && (
          <>
            <CompanyProductListing
              key={selectedCompany.id}
              profileId={selectedCompany.id}
              companySlug={selectedCompany.company_slug}
              companyName={selectedCompany.display_name}
              canAdd={actorRole !== "viewer"}
            />
            <CompanyProductQrPanel
              key={`${selectedCompany.company_slug}-qr`}
              companySlug={selectedCompany.company_slug}
              companyName={selectedCompany.display_name}
              profileId={selectedCompany.id}
            />
            <MedicineDataContributionHub companies={managedForHub} />
          </>
        )}

        {tab === "distribution" && (
          <CompanyDistributionManager companies={managedForHub} />
        )}

        {tab === "billing" && (
          <CompanyBillingPanel
            key={selectedCompany.company_slug}
            companySlug={selectedCompany.company_slug}
            companyName={selectedCompany.display_name}
          />
        )}

        {tab === "jobs" && (
          <Card className="border-primary/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <BriefcaseBusiness className="h-5 w-5 text-primary" />
                {t("Vacancies & recruitment", "الوظائف والتوظيف")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                {t(
                  "The previous /jobs professional network is not available. These links temporarily open the AI careers board (/careers-ai). Vacancy publishing and application review are not offered there.",
                  "شبكة الوظائف المهنية السابقة على /jobs غير متاحة. هذه الروابط تفتح مؤقتًا لوحة الوظائف بالذكاء الاصطناعي (/careers-ai). نشر الوظائف ومراجعة الطلبات غير متاحين هناك.",
                )}
              </p>
              <div className="flex flex-wrap gap-3">
                <Button asChild>
                  <a href="/careers-ai">
                    {t("Browse AI careers (temporary)", "تصفح الوظائف بالذكاء الاصطناعي (مؤقت)")}
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </a>
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Open vacancies for this company:",
                  "الوظائف المفتوحة لهذه الشركة:",
                )}{" "}
                <strong>{openJobsCount}</strong>
              </p>
            </CardContent>
          </Card>
        )}
      </section>

      <footer className="mt-10 rounded-2xl border bg-muted/30 p-5 text-sm text-muted-foreground">
        {t(
          "Product listings use company_workspace_products. New products stay in review until an administrator approves them, then the existing product page and QR codes apply. The starter cap is 50 products per company unless that company's product limit is raised.",
          "تستخدم قوائم المنتجات جدول company_workspace_products. تبقى المنتجات الجديدة قيد المراجعة حتى يوافق المسؤول، ثم تُستخدم صفحة المنتج ورموز QR الحالية. الحد الابتدائي 50 منتجًا لكل شركة ما لم يُرفع حد هذه الشركة.",
        )}
      </footer>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-2xl font-bold">{value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{label}</div>
      </CardContent>
    </Card>
  );
}
