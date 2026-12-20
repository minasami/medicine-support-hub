import { lazy, Suspense } from "react";
import { marketplaceEnabled } from "@/lib/marketplace/flags";
import { moodIndicatorEnabled } from "@/lib/mood-indicator/flags";
import { pharmalinkAdminQueueEnabled, pharmalinkEmployerEnabled } from "@/lib/pharmalink/appwrite-flags";
import { pharmalinkAwsEnabled } from "@/lib/pharmalink/api";
import { b2bPilotEnabled, b2bSupplierOrdersEnabled } from "@/lib/b2b/flags";
import { Switch, Route } from "wouter";

/** Full route table (from main App.tsx) plus /combinations and /regimens. */

// Eager home: Capacitor must not depend on a failed lazy chunk for "/".
import Landing from "@/pages/landing";
import CompanySubdomainHome from "@/pages/company-subdomain-home";
import { useCompanySubdomain } from "@/lib/company-subdomain-context";
const Manifesto = lazy(() => import("@/pages/manifesto"));
const CareersAiPage = lazy(() => import("@/pages/careers-ai"));
const PublicInfoPage = lazy(() => import("@/pages/public-info"));
const BrandPage = lazy(() => import("@/pages/brand"));
const LearningCenter = lazy(() => import("@/pages/learning-center"));
const HealthcareJourney = lazy(() => import("@/pages/healthcare-journey"));
const MedicinesEncyclopedia = lazy(
  () => import("@/pages/medicines-encyclopedia"),
);
const MedicineDetail = lazy(() => import("@/pages/medicine-detail"));
const InteractionChecker = lazy(() => import("@/pages/interaction-checker"));
const EmergencyCare = lazy(() => import("@/pages/emergency-care"));
const MedicineWorldSearch = lazy(
  () => import("@/pages/medicine-world-search"),
);
const PrivacyPolicy = lazy(() => import("@/pages/privacy-policy"));
const McpPrivacy = lazy(() => import("@/pages/mcp-privacy"));
const AccountDeletionPage = lazy(() => import("@/pages/account-deletion"));
const ManufacturerTerms = lazy(() => import("@/pages/manufacturer-terms"));
const MedicineMarketplace = lazy(() => import("@/pages/medicine-marketplace"));
const EntityDetail = lazy(() => import("@/pages/entity-detail"));
const EvaPharmaCompanyPage = lazy(() => import("@/pages/eva-pharma-company"));
const GenericDirectory = lazy(() =>
  import("@/pages/facet-directory").then((module) => ({
    default: module.GenericDirectory,
  })),
);
const DiseaseDirectory = lazy(() =>
  import("@/pages/facet-directory").then((module) => ({
    default: module.DiseaseDirectory,
  })),
);
const TherapeuticCategories = lazy(
  () => import("@/pages/therapeutic-categories"),
);
const MedicineEnrichmentAdmin = lazy(
  () => import("@/pages/medicine-enrichment-admin"),
);
const AdminPackshotQueue = lazy(() => import("@/pages/admin-packshot-queue"));
const InvitePage = lazy(() => import("@/pages/invite"));
const PrescriptionOcr = lazy(() => import("@/pages/prescription-ocr"));
const PrescriptionUploadPage = lazy(() => import("@/pages/prescription-upload-page"));
const PrescriptionReviewPage = lazy(() => import("@/pages/prescription-review-page"));
const OrderTrackingPage = lazy(() => import("@/pages/order-tracking-page"));
const MyRequestsPage = lazy(() => import("@/pages/my-requests-page"));
const QuotesPage = lazy(() => import("@/pages/quotes-page"));
const OrdersPage = lazy(() => import("@/pages/orders-page"));
const PharmacyIntegrationPage = lazy(() => import("@/pages/pharmacy-integration-page"));
const CompanyDashboardPage = lazy(() => import("@/pages/company-dashboard-page"));
const OrderChatPage = lazy(() => import("@/pages/order-chat-page"));
const AnnotationDashboardPage = lazy(() => import("@/pages/annotation-dashboard-page"));
const PharmacyQuotePage = lazy(() => import("@/pages/pharmacy-quote-page"));
// Services marketplace (Phase 1) — routes only exist when VITE_MARKETPLACE_ENABLED=true.
const MarketplaceHomePage = lazy(() => import("@/pages/marketplace-home-page"));
const MarketplaceRequestPage = lazy(() => import("@/pages/marketplace-request-page"));
const MarketplaceProviderPage = lazy(() => import("@/pages/marketplace-provider-page"));
const MARKETPLACE_ON = marketplaceEnabled();
// Mood indicator — routes only exist when VITE_MOOD_INDICATOR_ENABLED=true (tables not created yet).
const FoodsMoodPage = lazy(() => import("@/pages/foods-mood"));
const AdminMoodModeration = lazy(() => import("@/pages/admin-mood-moderation"));
const MOOD_ON = moodIndicatorEnabled();

const AnnotationReview = lazy(() => import("@/pages/annotation-review"));
const ItemExportDataSource = lazy(
  () => import("@/pages/data-source-item-export"),
);
const VerifiedProductDatabase = lazy(
  () => import("@/pages/verified-product-database"),
);
const CompanyProfiles = lazy(() => import("@/pages/company-profiles"));
const PatientAuthPage = lazy(() => import("@/pages/patient-auth-page"));
const ResetPasswordPage = lazy(() => import("@/pages/reset-password"));
const AuthCallbackPage = lazy(() => import("@/pages/auth-callback"));
const IndustryEpttsWorkshop = lazy(() => import("@/pages/industry-eptts-workshop"));
const IndustryContributionNetwork = lazy(
  () => import("@/pages/industry-contribution-network"),
);
const IndustryOpportunityMarketplace = lazy(
  () => import("@/pages/industry-opportunity-marketplace"),
);
const IndustryPricing = lazy(() => import("@/pages/industry-pricing"));
const ProfessionalJobs = lazy(() => import("@/pages/professional-jobs"));
const JobsOpeningPage = lazy(() => import("@/pages/jobs-opening"));
const JobsEmployersPublicPage = lazy(() => import("@/pages/jobs-employers-public"));
const CompanyWorkspace = lazy(() => import("@/pages/company-workspace"));
const B2BOrdersPage = lazy(() => import("@/pages/b2b-orders"));
const B2BSupplierCatalogPage = lazy(() => import("@/pages/b2b-supplier-catalog"));
const PlatformNetwork = lazy(() => import("@/pages/platform-network"));
const PlatformSearch = lazy(() => import("@/pages/platform-search"));
const WorkspacePage = lazy(() => import("@/pages/workspace"));
const BeneficiaryDetailPage = lazy(() => import("@/pages/beneficiary-detail"));
const ProgramDetailPage = lazy(() => import("@/pages/program-detail"));
const SupportRequestDetailPage = lazy(
  () => import("@/pages/support-request-detail"),
);
const PilotWorkspacePage = lazy(() => import("@/pages/pilot-workspace"));
const PilotReadinessPage = lazy(() => import("@/pages/pilot-readiness"));
const PilotLaunchChecklistPage = lazy(
  () => import("@/pages/pilot-launch-checklist"),
);
const PilotExecutiveSummaryPage = lazy(
  () => import("@/pages/pilot-executive-summary"),
);
const PilotGovernancePage = lazy(() => import("@/pages/pilot-governance"));
const PilotCommandCenterPage = lazy(
  () => import("@/pages/pilot-command-center"),
);
const PilotReportPage = lazy(() => import("@/pages/pilot-report"));
const PartnershipLeadsPage = lazy(() => import("@/pages/partnership-leads"));
const ImpactReportingPage = lazy(() => import("@/pages/impact-reporting"));
const Portal = lazy(() => import("@/pages/portal"));
const TrackOrder = lazy(() => import("@/pages/patient-track"));
const NgoDirectoryPage = lazy(() => import("@/pages/ngo-directory"));
const HealthcareDirectoryPage = lazy(() => import("@/pages/healthcare-directory"));
const CareWorkspacePage = lazy(() => import("@/pages/care-workspace"));
const PspDirectoryPage = lazy(() => import("@/pages/psp-directory"));
const BabyFormulasPage = lazy(() => import("@/pages/baby-formulas"));
const RequestForm = lazy(() => import("@/pages/patient-request"));
const AccountPage = lazy(() => import("@/pages/account"));
const Dashboard = lazy(() => import("@/pages/dashboard"));
const RequestDetail = lazy(() => import("@/pages/request-detail"));
const ClinicalAssistant = lazy(() => import("@/pages/clinical-assistant"));
const EmployeePortal = lazy(() => import("@/pages/employee"));
const ReviewerPortal = lazy(() => import("@/pages/reviewer"));
const PharmacistPortal = lazy(() => import("@/pages/pharmacist"));
const PharmacyPortal = lazy(() => import("@/pages/pharmacy"));
const PharmacyFinance = lazy(() => import("@/pages/pharmacy-finance"));
const PharmacyMembers = lazy(() => import("@/pages/pharmacy-members"));
const PharmacyInventory = lazy(() => import("@/pages/pharmacy-inventory"));
const PharmacyPurchases = lazy(() => import("@/pages/pharmacy-purchases"));
const PharmacyTraining = lazy(() => import("@/pages/pharmacy-training"));
const PharmacySettings = lazy(() => import("@/pages/pharmacy-settings"));
const PharmacySales = lazy(() => import("@/pages/pharmacy-sales"));
const PharmacyReports = lazy(() => import("@/pages/pharmacy-reports"));
const UserTools = lazy(() => import("@/pages/platform-admin-users"));
const PlatformIntegrationHub = lazy(
  () => import("@/pages/platform-integration-hub"),
);
const CoordinatorPortal = lazy(() => import("@/pages/coordinator"));
const DataEntryPortal = lazy(() => import("@/pages/data-entry"));
const AdminPortal = lazy(() => import("@/pages/admin"));
const AdminCommandHub = lazy(() => import("@/pages/admin-command-hub"));
const AdminControlCenter = lazy(() => import("@/pages/admin-control-center"));
const AdminCatalogQuality = lazy(() => import("@/pages/admin-catalog-quality"));
const AdminSearchAliases = lazy(() => import("@/pages/admin-search-aliases"));
const AdminAutomation = lazy(() => import("@/pages/admin-automation"));
const AdminIndustryContributions = lazy(
  () => import("@/pages/admin-industry-contributions"),
);
const AdminMarketplace = lazy(() => import("@/pages/admin-marketplace"));
const AdminConnectorProviders = lazy(() => import("@/pages/admin-connector-providers"));
const ConnectorLandingPage = lazy(() => import("@/pages/connector-landing"));
const ConnectorStockPage = lazy(() => import("@/pages/connector-stock"));
const ConnectorInquiriesPage = lazy(() => import("@/pages/connector-inquiries"));
const ConnectorB2BPage = lazy(() => import("@/pages/connector-b2b"));
// Pharmalink admin onboarding queue — only registered when VITE_PHARMALINK_ADMIN_QUEUE_ENABLED=true.
const AdminPharmalinkOnboarding = lazy(() => import("@/pages/admin-pharmalink-onboarding"));
const PHARMALINK_ADMIN_QUEUE_ON = pharmalinkAdminQueueEnabled();
// MedS Hub Jobs employer pilot — new routes only, registered when VITE_PHARMALINK_EMPLOYER_ENABLED=true.
const PharmalinkEmployersPage = lazy(() => import("@/pages/pharmalink-employers"));
// Employer desk on the AWS Jobs API — registered when VITE_PHARMALINK_AWS=true.
const PharmalinkEmployerDesk = lazy(() => import("@/pages/pharmalink-employer-desk"));
const AdminPharmalinkJobs = lazy(() => import("@/pages/admin-pharmalink-jobs"));
// Employer onboarding on AWS: the page itself enforces platform employer_admin through the API.
const AdminEmployersAws = lazy(() => import("@/pages/admin-employers-aws"));
// Commission rules: the page itself enforces platform_admin through the API.
const AdminCommissions = lazy(() => import("@/pages/admin-commissions"));
const AdminDelegations = lazy(() => import("@/pages/admin-delegations"));
const AdminPlatformAdmins = lazy(() => import("@/pages/admin-platform-admins"));
// The workspace for someone with a commission role: only their sellers, only their limits.
const MyCommissions = lazy(() => import("@/pages/my-commissions"));
// Referral program: the affiliate's own page, and the owner's screen (both enforce access through the API).
const AffiliatePage = lazy(() => import("@/pages/affiliate"));
const AdminAffiliates = lazy(() => import("@/pages/admin-affiliates"));
// Pharmacy stock and counter sales (self-serve; the pharmacy is the signed-in member).
const PharmacyCounter = lazy(() => import("@/pages/pharmacy-counter"));
const PHARMALINK_EMPLOYER_ON = pharmalinkEmployerEnabled();
const PHARMALINK_AWS_ON = pharmalinkAwsEnabled;
// B2B order-request pilot — new routes only, registered when VITE_B2B_PILOT_ENABLED=true.
const B2BRegisterPage = lazy(() => import("@/pages/b2b-register"));
const AdminB2BPage = lazy(() => import("@/pages/admin-b2b"));
const CompanyB2BPage = lazy(() => import("@/pages/company-b2b"));
const B2B_PILOT_ON = b2bPilotEnabled();
const B2B_SUPPLIER_ORDERS_ON = b2bSupplierOrdersEnabled();
const AdminNotifications = lazy(() => import("@/pages/admin-notifications"));
const AdminCommunity = lazy(() => import("@/pages/admin-community"));
const MappingAccuracyDashboard = lazy(
  () => import("@/pages/mapping-accuracy-dashboard"),
);
const SelloutInsightsPage = lazy(() => import("@/pages/sellout-insights"));
const PhysicianPortal = lazy(() => import("@/pages/physician"));
const BranchManagerPortal = lazy(() => import("@/pages/branch-manager"));
const CosmeticianPortal = lazy(() => import("@/pages/cosmetician"));
const NgoPortal = lazy(() => import("@/pages/ngo"));
const NgoDashboard = lazy(() => import("@/pages/ngo-dashboard"));
const NgoDonationsPage = lazy(() => import("@/pages/ngo-donations"));
const NgoAlternativesPage = lazy(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoAlternativesPage,
  })),
);
const NgoBeneficiariesPage = lazy(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoBeneficiariesPage,
  })),
);
const NgoBudgetsPage = lazy(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoBudgetsPage,
  })),
);
const NgoPartnersPage = lazy(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoPartnersPage,
  })),
);
const NgoProcurementPage = lazy(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoProcurementPage,
  })),
);
const NgoRequestsPage = lazy(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoRequestsPage,
  })),
);
const NotFound = lazy(() => import("@/pages/not-found"));
const NotificationCenter = lazy(() => import("@/pages/notification-center"));
const MonetizationDisclosure = lazy(
  () => import("@/pages/monetization-disclosure"),
);
const AdminHealthcareNetwork = lazy(
  () => import("@/pages/admin-healthcare-network"),
);
const BarcodeScanPage = lazy(() => import("@/pages/barcode-scan"));
const RelatedProductsPage = lazy(() => import("@/pages/related-products"));
const AlternativesRoute = lazy(() => import("@/pages/alternatives-route"));
const CombinationAnalyticsPage = lazy(() => import("@/pages/combination-analytics"));
const AiMcpPage = lazy(() => import("@/pages/ai-mcp"));

function PublicHome() {
  const state = useCompanySubdomain();
  if (state.status === "not-tenant" || state.status === "idle") return <Landing />;
  return <CompanySubdomainHome />;
}

export function AppRouter() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 bg-background px-4 text-center">
          <div
            className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent"
            aria-hidden
          />
          <p className="text-sm font-medium text-foreground">Loading…</p>
          <p className="text-xs text-muted-foreground">جار التحميل…</p>
        </div>
      }
    >
      <Switch>
        <Route path="/" component={PublicHome} />
        <Route path="/manifesto" component={Manifesto} />
        <Route path="/careers-ai" component={CareersAiPage} />
        <Route path="/careers-ai/*" component={CareersAiPage} />
        <Route path="/about" component={PublicInfoPage} />
        <Route path="/contact" component={PublicInfoPage} />
        <Route path="/ai" component={AiMcpPage} />
        <Route path="/mcp" component={AiMcpPage} />
        <Route path="/brand" component={BrandPage} />
        <Route path="/learn" component={LearningCenter} />
        <Route path="/journey" component={HealthcareJourney} />
        <Route path="/medicines" component={MedicinesEncyclopedia} />
        <Route path="/medicines/:id" component={MedicineDetail} />
        <Route path="/drug/:id" component={MedicineDetail} />
        <Route path="/interactions" component={InteractionChecker} />
        <Route path="/emergency" component={EmergencyCare} />
        <Route path="/emergency/*" component={EmergencyCare} />
        <Route path="/poisoning" component={EmergencyCare} />
        <Route path="/rx" component={MyRequestsPage} />
        <Route path="/quotes" component={QuotesPage} />
        <Route path="/orders" component={OrdersPage} />
        <Route path="/rx/upload" component={PrescriptionUploadPage} />
        <Route path="/prescription/review/:id" component={PrescriptionReviewPage} />
        <Route path="/order/chat/:order_id" component={OrderChatPage} />
        <Route path="/order/:order_id" component={OrderTrackingPage} />
        <Route path="/pharmacy/quote/:order_id" component={PharmacyQuotePage} />
        <Route path="/pharmacy/integration" component={PharmacyIntegrationPage} />
        <Route path="/company/dashboard" component={CompanyDashboardPage} />
        {MOOD_ON
          ? [
              <Route key="mood-foods" path="/foods" component={FoodsMoodPage} />,
              <Route key="mood-food" path="/foods/:key" component={FoodsMoodPage} />,
              <Route key="mood-admin" path="/admin/mood-moderation" component={AdminMoodModeration} />,
            ]
          : null}
        {MARKETPLACE_ON
          ? [
              <Route key="mkt-home" path="/services" component={MarketplaceHomePage} />,
              <Route key="mkt-provider" path="/services/provider" component={MarketplaceProviderPage} />,
              <Route key="mkt-request" path="/services/request/:id" component={MarketplaceRequestPage} />,
            ]
          : null}
        <Route path="/pharmacist/annotations" component={AnnotationDashboardPage} />
        <Route path="/rx/:id" component={RequestDetail} />
        <Route path="/invite" component={InvitePage} />
        <Route path="/prescription-ocr" component={PrescriptionOcr} />
        <Route path="/ocr" component={PrescriptionOcr} />
        <Route path="/annotations" component={AnnotationReview} />
        <Route path="/world-search" component={MedicineWorldSearch} />
        <Route path="/catalog/:id" component={MedicineDetail} />
        <Route path="/medicine/:id" component={MedicineDetail} />
        <Route path="/privacy" component={PrivacyPolicy} />
        <Route path="/privacy-policy" component={PrivacyPolicy} />
        <Route path="/mcp-privacy" component={McpPrivacy} />
        <Route path="/connector-privacy" component={McpPrivacy} />
        <Route path="/account-deletion" component={AccountDeletionPage} />
        <Route path="/delete-account" component={AccountDeletionPage} />
        <Route path="/terms" component={ManufacturerTerms} />
        <Route path="/manufacturer-terms" component={ManufacturerTerms} />
        <Route path="/marketplace" component={MedicineMarketplace} />
        <Route path="/connector" component={ConnectorLandingPage} />
        <Route path="/connector/stock" component={ConnectorStockPage} />
        <Route path="/connector/inquiries" component={ConnectorInquiriesPage} />
        <Route path="/connector/business" component={ConnectorB2BPage} />
        {B2B_PILOT_ON ? <Route path="/b2b/register" component={B2BRegisterPage} /> : null}
        {B2B_PILOT_ON ? <Route path="/company/b2b" component={CompanyB2BPage} /> : null}
        {B2B_SUPPLIER_ORDERS_ON ? <Route path="/b2b/orders" component={B2BOrdersPage} /> : null}
        {B2B_SUPPLIER_ORDERS_ON ? <Route path="/b2b/order/:slug" component={B2BSupplierCatalogPage} /> : null}
        <Route path="/combinations" component={CombinationAnalyticsPage} />
        <Route path="/regimens" component={CombinationAnalyticsPage} />
        <Route path="/scan" component={BarcodeScanPage} />
        <Route path="/barcode" component={BarcodeScanPage} />
        <Route path="/similars/:value" component={RelatedProductsPage} />
        <Route path="/alternatives/:value" component={AlternativesRoute} />
        <Route path="/company-products/:value" component={RelatedProductsPage} />
        <Route path="/companies/eva-pharma" component={EvaPharmaCompanyPage} />
        <Route path="/companies/:slug" component={EntityDetail} />
        <Route path="/companies" component={CompanyProfiles} />
        <Route path="/generics" component={GenericDirectory} />
        <Route path="/diseases" component={DiseaseDirectory} />
        <Route path="/categories" component={TherapeuticCategories} />
        <Route path="/verified-database" component={VerifiedProductDatabase} />
        <Route path="/industry/eptts" component={IndustryEpttsWorkshop} />
        <Route path="/industry/pricing" component={IndustryPricing} />
        <Route path="/industry" component={IndustryContributionNetwork} />
        <Route
          path="/industry/opportunities"
          component={IndustryOpportunityMarketplace}
        />
        <Route path="/company-workspace" component={CompanyWorkspace} />
        <Route path="/industry/workspace" component={CompanyWorkspace} />
        <Route path="/clinics" component={HealthcareDirectoryPage} />
        <Route path="/clinics/emr" component={CareWorkspacePage} />
        <Route path="/ngos/:slug" component={NgoDirectoryPage} />
        <Route path="/ngos" component={NgoDirectoryPage} />
        <Route path="/psps/:slug" component={PspDirectoryPage} />
        <Route path="/psps" component={PspDirectoryPage} />
        <Route path="/formulas" component={BabyFormulasPage} />
        <Route path="/patient-auth" component={PatientAuthPage} />
        <Route path="/login" component={PatientAuthPage} />
        {/* /signup is the address a new visitor is given; it opens the same page on the sign-up tab. */}
        <Route path="/signup" component={PatientAuthPage} />
        <Route path="/reset-password" component={ResetPasswordPage} />
        <Route path="/auth/callback" component={AuthCallbackPage} />
        <Route path="/account" component={AccountPage} />
        {/* The cold-visitor explainer an employer reaches from a WhatsApp or email link. No sign-in. */}
        <Route path="/jobs/employers" component={JobsEmployersPublicPage} />
        {PHARMALINK_EMPLOYER_ON ? <Route path="/jobs/employers/pilot" component={PharmalinkEmployersPage} /> : null}
        {PHARMALINK_AWS_ON ? <Route path="/jobs/employer" component={PharmalinkEmployerDesk} /> : null}
        <Route path="/jobs" component={ProfessionalJobs} />
        {/* One vacancy an employer published on its own careers page (feed: /data/jobs-external.json). */}
        <Route path="/jobs/opening/:slug" component={JobsOpeningPage} />
        <Route path="/network" component={PlatformNetwork} />
        <Route path="/search" component={PlatformSearch} />
        <Route path="/notifications" component={NotificationCenter} />
        <Route path="/disclosures" component={MonetizationDisclosure} />
        <Route path="/admin/control-center" component={AdminControlCenter} />
        <Route path="/admin/employers" component={AdminEmployersAws} />
        <Route path="/admin/commissions" component={AdminCommissions} />
        <Route path="/admin/delegations" component={AdminDelegations} />
        <Route path="/admin/platform-admins" component={AdminPlatformAdmins} />
        <Route path="/commissions" component={MyCommissions} />
        <Route path="/admin/affiliates" component={AdminAffiliates} />
        <Route path="/affiliate" component={AffiliatePage} />
        <Route path="/admin/catalog-quality" component={AdminCatalogQuality} />
        <Route path="/admin/search-aliases" component={AdminSearchAliases} />
        <Route path="/admin/automation" component={AdminAutomation} />
        <Route path="/admin/notifications" component={AdminNotifications} />
        <Route path="/admin/community" component={AdminCommunity} />
        <Route
          path="/admin/mapping-accuracy"
          component={MappingAccuracyDashboard}
        />
        <Route path="/admin/sellout" component={SelloutInsightsPage} />
        <Route
          path="/admin/medicine-enrichment"
          component={MedicineEnrichmentAdmin}
        />
        <Route path="/admin/packshot-queue" component={AdminPackshotQueue} />
        <Route path="/admin/industry" component={AdminIndustryContributions} />
        <Route path="/admin/marketplace" component={AdminMarketplace} />
        <Route path="/admin/connector" component={AdminConnectorProviders} />
        {PHARMALINK_ADMIN_QUEUE_ON ? <Route path="/admin/pharmalink/onboarding" component={AdminPharmalinkOnboarding} /> : null}
        {PHARMALINK_EMPLOYER_ON ? <Route path="/admin/pharmalink/jobs" component={AdminPharmalinkJobs} /> : null}
        {B2B_PILOT_ON ? <Route path="/admin/b2b" component={AdminB2BPage} /> : null}
        <Route
          path="/admin/healthcare-network"
          component={AdminHealthcareNetwork}
        />
        <Route
          path="/data-sources/item-export-20260501"
          component={ItemExportDataSource}
        />
        <Route path="/integrations" component={PlatformIntegrationHub} />
        <Route path="/workspace" component={WorkspacePage} />
        <Route path="/workspace/programs/:id" component={ProgramDetailPage} />
        <Route
          path="/workspace/beneficiaries/:id"
          component={BeneficiaryDetailPage}
        />
        <Route
          path="/workspace/requests/:id"
          component={SupportRequestDetailPage}
        />
        <Route
          path="/workspace/pilot-command/:id"
          component={PilotCommandCenterPage}
        />
        <Route path="/workspace/pilots/:id" component={PilotWorkspacePage} />
        <Route
          path="/workspace/pilot-readiness/:id"
          component={PilotReadinessPage}
        />
        <Route
          path="/workspace/pilot-launch/:id"
          component={PilotLaunchChecklistPage}
        />
        <Route
          path="/workspace/pilot-executive/:id"
          component={PilotExecutiveSummaryPage}
        />
        <Route
          path="/workspace/pilot-governance/:id"
          component={PilotGovernancePage}
        />
        <Route path="/workspace/pilot-report/:id" component={PilotReportPage} />
        <Route path="/admin/leads" component={PartnershipLeadsPage} />
        <Route path="/impact" component={ImpactReportingPage} />
        <Route path="/track" component={TrackOrder} />
        <Route path="/request" component={RequestForm} />
        <Route path="/clinical-assistant" component={ClinicalAssistant} />
        <Route path="/ngo" component={NgoPortal} />
        <Route path="/ngo/dashboard" component={NgoDashboard} />
        <Route path="/ngo/donations" component={NgoDonationsPage} />
        <Route path="/ngo/beneficiaries" component={NgoBeneficiariesPage} />
        <Route path="/ngo/requests" component={NgoRequestsPage} />
        <Route path="/ngo/alternatives" component={NgoAlternativesPage} />
        <Route path="/ngo/partners" component={NgoPartnersPage} />
        <Route path="/ngo/procurement" component={NgoProcurementPage} />
        <Route path="/ngo/budgets" component={NgoBudgetsPage} />
        <Route path="/portal" component={Portal} />
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/requests/:id" component={RequestDetail} />
        <Route path="/employee" component={EmployeePortal} />
        <Route path="/reviewer" component={ReviewerPortal} />
        <Route path="/pharmacist" component={PharmacistPortal} />
        <Route path="/pharmacy" component={PharmacyPortal} />
        <Route path="/pharmacy/counter" component={PharmacyCounter} />
        <Route path="/pharmacy/sales" component={PharmacySales} />
        <Route path="/pharmacy/purchases" component={PharmacyPurchases} />
        <Route path="/pharmacy/inventory" component={PharmacyInventory} />
        <Route path="/pharmacy/finance" component={PharmacyFinance} />
        <Route path="/pharmacy/reports" component={PharmacyReports} />
        <Route path="/pharmacy/members" component={PharmacyMembers} />
        <Route path="/pharmacy/training" component={PharmacyTraining} />
        <Route path="/pharmacy/settings" component={PharmacySettings} />
        <Route path="/physician" component={PhysicianPortal} />
        <Route path="/branch-manager" component={BranchManagerPortal} />
        <Route path="/cosmetician" component={CosmeticianPortal} />
        <Route path="/admin/hub" component={AdminCommandHub} />
        <Route path="/admin/legacy" component={AdminPortal} />
        <Route path="/admin" component={AdminCommandHub} />
        <Route path="/admin/users" component={UserTools} />
        <Route path="/data-entry" component={DataEntryPortal} />
        <Route path="/coordinator" component={CoordinatorPortal} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}
