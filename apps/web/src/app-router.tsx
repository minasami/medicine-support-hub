import { Suspense } from "react";
import { lazyRoute } from "@/lib/chunk-reload";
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
const Manifesto = lazyRoute(() => import("@/pages/manifesto"));
const CareersAiPage = lazyRoute(() => import("@/pages/careers-ai"));
const PublicInfoPage = lazyRoute(() => import("@/pages/public-info"));
const BrandPage = lazyRoute(() => import("@/pages/brand"));
const LearningCenter = lazyRoute(() => import("@/pages/learning-center"));
const HealthcareJourney = lazyRoute(() => import("@/pages/healthcare-journey"));
const MedicinesEncyclopedia = lazyRoute(
  () => import("@/pages/medicines-encyclopedia"),
);
const MedicineDetail = lazyRoute(() => import("@/pages/medicine-detail"));
const InteractionChecker = lazyRoute(() => import("@/pages/interaction-checker"));
const EmergencyCare = lazyRoute(() => import("@/pages/emergency-care"));
const EmergencyGovernorate = lazyRoute(() => import("@/pages/emergency-governorate"));
const MedicineWorldSearch = lazyRoute(
  () => import("@/pages/medicine-world-search"),
);
const PrivacyPolicy = lazyRoute(() => import("@/pages/privacy-policy"));
const McpPrivacy = lazyRoute(() => import("@/pages/mcp-privacy"));
const AccountDeletionPage = lazyRoute(() => import("@/pages/account-deletion"));
const ManufacturerTerms = lazyRoute(() => import("@/pages/manufacturer-terms"));
const MedicineMarketplace = lazyRoute(() => import("@/pages/medicine-marketplace"));
const EntityDetail = lazyRoute(() => import("@/pages/entity-detail"));
const EvaPharmaCompanyPage = lazyRoute(() => import("@/pages/eva-pharma-company"));
const GenericDirectory = lazyRoute(() =>
  import("@/pages/facet-directory").then((module) => ({
    default: module.GenericDirectory,
  })),
);
const DiseaseDirectory = lazyRoute(() =>
  import("@/pages/facet-directory").then((module) => ({
    default: module.DiseaseDirectory,
  })),
);
const TherapeuticCategories = lazyRoute(
  () => import("@/pages/therapeutic-categories"),
);
const MedicineEnrichmentAdmin = lazyRoute(
  () => import("@/pages/medicine-enrichment-admin"),
);
const AdminPackshotQueue = lazyRoute(() => import("@/pages/admin-packshot-queue"));
const InvitePage = lazyRoute(() => import("@/pages/invite"));
const PrescriptionOcr = lazyRoute(() => import("@/pages/prescription-ocr"));
const PrescriptionUploadPage = lazyRoute(() => import("@/pages/prescription-upload-page"));
const PrescriptionReviewPage = lazyRoute(() => import("@/pages/prescription-review-page"));
const OrderTrackingPage = lazyRoute(() => import("@/pages/order-tracking-page"));
const MyRequestsPage = lazyRoute(() => import("@/pages/my-requests-page"));
const QuotesPage = lazyRoute(() => import("@/pages/quotes-page"));
const OrdersPage = lazyRoute(() => import("@/pages/orders-page"));
const PharmacyIntegrationPage = lazyRoute(() => import("@/pages/pharmacy-integration-page"));
const CompanyDashboardPage = lazyRoute(() => import("@/pages/company-dashboard-page"));
const OrderChatPage = lazyRoute(() => import("@/pages/order-chat-page"));
const AnnotationDashboardPage = lazyRoute(() => import("@/pages/annotation-dashboard-page"));
const PharmacyQuotePage = lazyRoute(() => import("@/pages/pharmacy-quote-page"));
// Services marketplace (Phase 1) — routes only exist when VITE_MARKETPLACE_ENABLED=true.
const MarketplaceHomePage = lazyRoute(() => import("@/pages/marketplace-home-page"));
const MarketplaceRequestPage = lazyRoute(() => import("@/pages/marketplace-request-page"));
const MarketplaceProviderPage = lazyRoute(() => import("@/pages/marketplace-provider-page"));
const MARKETPLACE_ON = marketplaceEnabled();
// Mood indicator — routes only exist when VITE_MOOD_INDICATOR_ENABLED=true (tables not created yet).
const FoodsMoodPage = lazyRoute(() => import("@/pages/foods-mood"));
const AdminMoodModeration = lazyRoute(() => import("@/pages/admin-mood-moderation"));
const MOOD_ON = moodIndicatorEnabled();

const AnnotationReview = lazyRoute(() => import("@/pages/annotation-review"));
const ItemExportDataSource = lazyRoute(
  () => import("@/pages/data-source-item-export"),
);
const VerifiedProductDatabase = lazyRoute(
  () => import("@/pages/verified-product-database"),
);
const CompanyProfiles = lazyRoute(() => import("@/pages/company-profiles"));
const PatientAuthPage = lazyRoute(() => import("@/pages/patient-auth-page"));
const ResetPasswordPage = lazyRoute(() => import("@/pages/reset-password"));
const AuthCallbackPage = lazyRoute(() => import("@/pages/auth-callback"));
const IndustryEpttsWorkshop = lazyRoute(() => import("@/pages/industry-eptts-workshop"));
const IndustryContributionNetwork = lazyRoute(
  () => import("@/pages/industry-contribution-network"),
);
const IndustryOpportunityMarketplace = lazyRoute(
  () => import("@/pages/industry-opportunity-marketplace"),
);
const IndustryPricing = lazyRoute(() => import("@/pages/industry-pricing"));
const ProfessionalJobs = lazyRoute(() => import("@/pages/professional-jobs"));
const JobsOpeningPage = lazyRoute(() => import("@/pages/jobs-opening"));
const JobsEmployersPublicPage = lazyRoute(() => import("@/pages/jobs-employers-public"));
const CompanyWorkspace = lazyRoute(() => import("@/pages/company-workspace"));
const B2BOrdersPage = lazyRoute(() => import("@/pages/b2b-orders"));
const B2BSupplierCatalogPage = lazyRoute(() => import("@/pages/b2b-supplier-catalog"));
const PlatformNetwork = lazyRoute(() => import("@/pages/platform-network"));
const PlatformSearch = lazyRoute(() => import("@/pages/platform-search"));
const WorkspacePage = lazyRoute(() => import("@/pages/workspace"));
const BeneficiaryDetailPage = lazyRoute(() => import("@/pages/beneficiary-detail"));
const ProgramDetailPage = lazyRoute(() => import("@/pages/program-detail"));
const SupportRequestDetailPage = lazyRoute(
  () => import("@/pages/support-request-detail"),
);
const PilotWorkspacePage = lazyRoute(() => import("@/pages/pilot-workspace"));
const PilotReadinessPage = lazyRoute(() => import("@/pages/pilot-readiness"));
const PilotLaunchChecklistPage = lazyRoute(
  () => import("@/pages/pilot-launch-checklist"),
);
const PilotExecutiveSummaryPage = lazyRoute(
  () => import("@/pages/pilot-executive-summary"),
);
const PilotGovernancePage = lazyRoute(() => import("@/pages/pilot-governance"));
const PilotCommandCenterPage = lazyRoute(
  () => import("@/pages/pilot-command-center"),
);
const PilotReportPage = lazyRoute(() => import("@/pages/pilot-report"));
const PartnershipLeadsPage = lazyRoute(() => import("@/pages/partnership-leads"));
const ImpactReportingPage = lazyRoute(() => import("@/pages/impact-reporting"));
const Portal = lazyRoute(() => import("@/pages/portal"));
const TrackOrder = lazyRoute(() => import("@/pages/patient-track"));
const NgoDirectoryPage = lazyRoute(() => import("@/pages/ngo-directory"));
const HealthcareDirectoryPage = lazyRoute(() => import("@/pages/healthcare-directory"));
const CareWorkspacePage = lazyRoute(() => import("@/pages/care-workspace"));
const PspDirectoryPage = lazyRoute(() => import("@/pages/psp-directory"));
const BabyFormulasPage = lazyRoute(() => import("@/pages/baby-formulas"));
const RequestForm = lazyRoute(() => import("@/pages/patient-request"));
const AccountPage = lazyRoute(() => import("@/pages/account"));
const Dashboard = lazyRoute(() => import("@/pages/dashboard"));
const RequestDetail = lazyRoute(() => import("@/pages/request-detail"));
const ClinicalAssistant = lazyRoute(() => import("@/pages/clinical-assistant"));
const EmployeePortal = lazyRoute(() => import("@/pages/employee"));
const ReviewerPortal = lazyRoute(() => import("@/pages/reviewer"));
const PharmacistPortal = lazyRoute(() => import("@/pages/pharmacist"));
const PharmacyPortal = lazyRoute(() => import("@/pages/pharmacy"));
const PharmacyFinance = lazyRoute(() => import("@/pages/pharmacy-finance"));
const PharmacyMembers = lazyRoute(() => import("@/pages/pharmacy-members"));
const PharmacyInventory = lazyRoute(() => import("@/pages/pharmacy-inventory"));
const PharmacyPurchases = lazyRoute(() => import("@/pages/pharmacy-purchases"));
const PharmacyTraining = lazyRoute(() => import("@/pages/pharmacy-training"));
const PharmacySettings = lazyRoute(() => import("@/pages/pharmacy-settings"));
const PharmacySales = lazyRoute(() => import("@/pages/pharmacy-sales"));
const PharmacyReports = lazyRoute(() => import("@/pages/pharmacy-reports"));
const UserTools = lazyRoute(() => import("@/pages/platform-admin-users"));
const PlatformIntegrationHub = lazyRoute(
  () => import("@/pages/platform-integration-hub"),
);
const CoordinatorPortal = lazyRoute(() => import("@/pages/coordinator"));
const DataEntryPortal = lazyRoute(() => import("@/pages/data-entry"));
const AdminPortal = lazyRoute(() => import("@/pages/admin"));
const AdminCommandHub = lazyRoute(() => import("@/pages/admin-command-hub"));
const AdminControlCenter = lazyRoute(() => import("@/pages/admin-control-center"));
const AdminCatalogQuality = lazyRoute(() => import("@/pages/admin-catalog-quality"));
const AdminSearchAliases = lazyRoute(() => import("@/pages/admin-search-aliases"));
const AdminAutomation = lazyRoute(() => import("@/pages/admin-automation"));
const AdminIndustryContributions = lazyRoute(
  () => import("@/pages/admin-industry-contributions"),
);
const AdminMarketplace = lazyRoute(() => import("@/pages/admin-marketplace"));
const AdminConnectorProviders = lazyRoute(() => import("@/pages/admin-connector-providers"));
const ConnectorLandingPage = lazyRoute(() => import("@/pages/connector-landing"));
const ConnectorStockPage = lazyRoute(() => import("@/pages/connector-stock"));
const ConnectorInquiriesPage = lazyRoute(() => import("@/pages/connector-inquiries"));
const ConnectorB2BPage = lazyRoute(() => import("@/pages/connector-b2b"));
// Pharmalink admin onboarding queue — only registered when VITE_PHARMALINK_ADMIN_QUEUE_ENABLED=true.
const AdminPharmalinkOnboarding = lazyRoute(() => import("@/pages/admin-pharmalink-onboarding"));
const PHARMALINK_ADMIN_QUEUE_ON = pharmalinkAdminQueueEnabled();
// MedS Hub Jobs employer pilot — new routes only, registered when VITE_PHARMALINK_EMPLOYER_ENABLED=true.
const PharmalinkEmployersPage = lazyRoute(() => import("@/pages/pharmalink-employers"));
// Employer desk on the AWS Jobs API — registered when VITE_PHARMALINK_AWS=true.
const PharmalinkEmployerDesk = lazyRoute(() => import("@/pages/pharmalink-employer-desk"));
const AdminPharmalinkJobs = lazyRoute(() => import("@/pages/admin-pharmalink-jobs"));
// Employer onboarding on AWS: the page itself enforces platform employer_admin through the API.
const AdminEmployersAws = lazyRoute(() => import("@/pages/admin-employers-aws"));
// Commission rules: the page itself enforces platform_admin through the API.
const AdminCommissions = lazyRoute(() => import("@/pages/admin-commissions"));
const AdminDelegations = lazyRoute(() => import("@/pages/admin-delegations"));
const AdminPlatformAdmins = lazyRoute(() => import("@/pages/admin-platform-admins"));
// The workspace for someone with a commission role: only their sellers, only their limits.
const MyCommissions = lazyRoute(() => import("@/pages/my-commissions"));
// Referral program: the affiliate's own page, and the owner's screen (both enforce access through the API).
const AffiliatePage = lazyRoute(() => import("@/pages/affiliate"));
const AdminAffiliates = lazyRoute(() => import("@/pages/admin-affiliates"));
// Pharmacy stock and counter sales (self-serve; the pharmacy is the signed-in member).
const PharmacyCounter = lazyRoute(() => import("@/pages/pharmacy-counter"));
const PHARMALINK_EMPLOYER_ON = pharmalinkEmployerEnabled();
const PHARMALINK_AWS_ON = pharmalinkAwsEnabled;
// B2B order-request pilot — new routes only, registered when VITE_B2B_PILOT_ENABLED=true.
const B2BRegisterPage = lazyRoute(() => import("@/pages/b2b-register"));
const AdminB2BPage = lazyRoute(() => import("@/pages/admin-b2b"));
const CompanyB2BPage = lazyRoute(() => import("@/pages/company-b2b"));
const B2B_PILOT_ON = b2bPilotEnabled();
const B2B_SUPPLIER_ORDERS_ON = b2bSupplierOrdersEnabled();
const AdminNotifications = lazyRoute(() => import("@/pages/admin-notifications"));
const AdminCommunity = lazyRoute(() => import("@/pages/admin-community"));
const MappingAccuracyDashboard = lazyRoute(
  () => import("@/pages/mapping-accuracy-dashboard"),
);
const SelloutInsightsPage = lazyRoute(() => import("@/pages/sellout-insights"));
const PhysicianPortal = lazyRoute(() => import("@/pages/physician"));
const BranchManagerPortal = lazyRoute(() => import("@/pages/branch-manager"));
const CosmeticianPortal = lazyRoute(() => import("@/pages/cosmetician"));
const NgoPortal = lazyRoute(() => import("@/pages/ngo"));
const NgoDashboard = lazyRoute(() => import("@/pages/ngo-dashboard"));
const NgoDonationsPage = lazyRoute(() => import("@/pages/ngo-donations"));
const NgoAlternativesPage = lazyRoute(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoAlternativesPage,
  })),
);
const NgoBeneficiariesPage = lazyRoute(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoBeneficiariesPage,
  })),
);
const NgoBudgetsPage = lazyRoute(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoBudgetsPage,
  })),
);
const NgoPartnersPage = lazyRoute(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoPartnersPage,
  })),
);
const NgoProcurementPage = lazyRoute(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoProcurementPage,
  })),
);
const NgoRequestsPage = lazyRoute(() =>
  import("@/pages/ngo-sections").then((module) => ({
    default: module.NgoRequestsPage,
  })),
);
const NotFound = lazyRoute(() => import("@/pages/not-found"));
const NotificationCenter = lazyRoute(() => import("@/pages/notification-center"));
const MonetizationDisclosure = lazyRoute(
  () => import("@/pages/monetization-disclosure"),
);
const AdminHealthcareNetwork = lazyRoute(
  () => import("@/pages/admin-healthcare-network"),
);
const BarcodeScanPage = lazyRoute(() => import("@/pages/barcode-scan"));
const RelatedProductsPage = lazyRoute(() => import("@/pages/related-products"));
const AlternativesRoute = lazyRoute(() => import("@/pages/alternatives-route"));
const CombinationAnalyticsPage = lazyRoute(() => import("@/pages/combination-analytics"));
const AiMcpPage = lazyRoute(() => import("@/pages/ai-mcp"));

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
        <Route path="/emergency/:governorate" component={EmergencyGovernorate} />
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
