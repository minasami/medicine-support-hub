import { lazy, Suspense, useEffect } from "react";
import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouteSeo } from "@/components/route-seo";
import { LanguageProvider } from "@/lib/i18n";
import { RoleProvider } from "@/lib/role";
import { AuthProvider } from "@/lib/auth";
import { PatientAuthProvider } from "@/lib/patient-auth";
import { Layout } from "@/components/layout";
import { JourneyContinuity } from "@/components/journey-continuity";
import { client as appwriteClient } from "@/lib/appwrite";
import { startAdaptiveBeacon } from "@/lib/adaptive";
import { startDeepLinkListener } from "@/lib/deep-links";
import { useLocation as useWouterLocation } from "wouter";

const Landing = lazy(() => import("@/pages/landing"));
const Manifesto = lazy(() => import("@/pages/manifesto"));
const PublicInfoPage = lazy(() => import("@/pages/public-info"));
const BrandPage = lazy(() => import("@/pages/brand"));
const LearningCenter = lazy(() => import("@/pages/learning-center"));
const HealthcareJourney = lazy(() => import("@/pages/healthcare-journey"));
const MedicinesEncyclopedia = lazy(
  () => import("@/pages/medicines-encyclopedia"),
);
const MedicineDetail = lazy(() => import("@/pages/medicine-detail"));
const MedicineWorldSearch = lazy(
  () => import("@/pages/medicine-world-search"),
);
const PrivacyPolicy = lazy(() => import("@/pages/privacy-policy"));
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
const OrderChatPage = lazy(() => import("@/pages/order-chat-page"));
const AnnotationDashboardPage = lazy(() => import("@/pages/annotation-dashboard-page"));
const PharmacyQuotePage = lazy(() => import("@/pages/pharmacy-quote-page"));

const AnnotationReview = lazy(() => import("@/pages/annotation-review"));
const ItemExportDataSource = lazy(
  () => import("@/pages/data-source-item-export"),
);
const VerifiedProductDatabase = lazy(
  () => import("@/pages/verified-product-database"),
);
const CompanyProfiles = lazy(() => import("@/pages/company-profiles"));
const PatientAuthPage = lazy(() => import("@/pages/patient-auth-page"));
const IndustryContributionNetwork = lazy(
  () => import("@/pages/industry-contribution-network"),
);
const IndustryOpportunityMarketplace = lazy(
  () => import("@/pages/industry-opportunity-marketplace"),
);
const ProfessionalJobs = lazy(() => import("@/pages/professional-jobs"));
const CompanyWorkspace = lazy(() => import("@/pages/company-workspace"));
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
const AdminAutomation = lazy(() => import("@/pages/admin-automation"));
const AdminIndustryContributions = lazy(
  () => import("@/pages/admin-industry-contributions"),
);
const AdminMarketplace = lazy(() => import("@/pages/admin-marketplace"));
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
const CombinationAnalyticsPage = lazy(() => import("@/pages/combination-analytics"));
const AiMcpPage = lazy(() => import("@/pages/ai-mcp"));
const McpOAuthPage = lazy(() => import("@/pages/mcp-oauth"));
