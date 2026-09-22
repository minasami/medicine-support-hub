import { lazy, Suspense } from "react";
import { Switch, Route } from "wouter";

const Landing = lazy(() => import("@/pages/landing"));
const Manifesto = lazy(() => import("@/pages/manifesto"));
const PublicInfoPage = lazy(() => import("@/pages/public-info"));
const BrandPage = lazy(() => import("@/pages/brand"));
const LearningCenter = lazy(() => import("@/pages/learning-center"));
const HealthcareJourney = lazy(() => import("@/pages/healthcare-journey"));
const MedicinesEncyclopedia = lazy(() => import("@/pages/medicines-encyclopedia"));
const MedicineDetail = lazy(() => import("@/pages/medicine-detail"));
const MedicineWorldSearch = lazy(() => import("@/pages/medicine-world-search"));
const PrivacyPolicy = lazy(() => import("@/pages/privacy-policy"));
const ManufacturerTerms = lazy(() => import("@/pages/manufacturer-terms"));
const MedicineMarketplace = lazy(() => import("@/pages/medicine-marketplace"));
const EntityDetail = lazy(() => import("@/pages/entity-detail"));
const CombinationAnalyticsPage = lazy(() => import("@/pages/combination-analytics"));
const RelatedProductsPage = lazy(() => import("@/pages/related-products"));
const NotFound = lazy(() => import("@/pages/not-found"));
const AiMcpPage = lazy(() => import("@/pages/ai-mcp"));

/** Full route table lives here so App.tsx stays a small shell. */
export function AppRouter() {
  return (
    <Suspense fallback={<div className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground">Loading…</div>}>
      <Switch>
        <Route path="/" component={Landing} />
        <Route path="/manifesto" component={Manifesto} />
        <Route path="/about" component={PublicInfoPage} />
        <Route path="/ai" component={AiMcpPage} />
        <Route path="/mcp" component={AiMcpPage} />
        <Route path="/brand" component={BrandPage} />
        <Route path="/learn" component={LearningCenter} />
        <Route path="/journey" component={HealthcareJourney} />
        <Route path="/medicines" component={MedicinesEncyclopedia} />
        <Route path="/medicines/:id" component={MedicineDetail} />
        <Route path="/drug/:id" component={MedicineDetail} />
        <Route path="/catalog/:id" component={MedicineDetail} />
        <Route path="/medicine/:id" component={MedicineDetail} />
        <Route path="/world-search" component={MedicineWorldSearch} />
        <Route path="/privacy" component={PrivacyPolicy} />
        <Route path="/privacy-policy" component={PrivacyPolicy} />
        <Route path="/terms" component={ManufacturerTerms} />
        <Route path="/marketplace" component={MedicineMarketplace} />
        <Route path="/combinations" component={CombinationAnalyticsPage} />
        <Route path="/regimens" component={CombinationAnalyticsPage} />
        <Route path="/similars/:value" component={RelatedProductsPage} />
        <Route path="/alternatives/:value" component={RelatedProductsPage} />
        <Route path="/companies/:slug" component={EntityDetail} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}
