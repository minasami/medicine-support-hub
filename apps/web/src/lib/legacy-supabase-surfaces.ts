/**
 * Leftover `/rest/v1/...` Supabase paths that are not already adapted
 * (encyclopedia search, company portfolio, company directory, medicines)
 * or already gated (#380 engagement, #381 web push).
 *
 * Flip a surface flag only when a real Appwrite collection or function
 * exists for that feature. Reads must stay capped and indexed; writes
 * must fail closed. Do not invent counts or pretend an unsaved action
 * succeeded.
 */
export const LEGACY_SUPABASE_SURFACES: Record<
  "companyPublicExtras" | "companyDistribution" | "publicDirectories" | "contributionForms" | "workspaces" | "adminLegacy",
  boolean
> = {
  companyPublicExtras: false,
  companyDistribution: false,
  publicDirectories: false,
  contributionForms: false,
  workspaces: false,
  adminLegacy: false,
};

export type LegacySupabaseSurface = keyof typeof LEGACY_SUPABASE_SURFACES;

export const LEGACY_SUPABASE_ENDPOINTS: Record<LegacySupabaseSurface, readonly string[]> = {
  companyPublicExtras: [
    "/rest/v1/medicine_company_profiles",
    "/rest/v1/industry_company_contributions",
    "/rest/v1/company_directory_resolutions_v1",
  ],
  companyDistribution: [
    "/rest/v1/medicine_distribution_availability",
    "/rest/v1/company_area_representatives",
    "/rest/v1/company_representative_messages",
  ],
  publicDirectories: [
    "/rest/v1/professional_job_posts",
    "/rest/v1/professional_job_applications",
    "/rest/v1/professional_profiles",
    "/rest/v1/professional_employment_records",
    "/rest/v1/employment_verification_requests",
    "/rest/v1/rpc/review_employment_verification",
    "/rest/v1/rpc/review_professional_job_application",
    "/rest/v1/marketplace_public_sellers_v1",
    "/rest/v1/marketplace_public_offers_v1",
    "/rest/v1/marketplace_seller_applications",
    "/rest/v1/marketplace_seller_profiles",
    "/rest/v1/marketplace_medicine_offers",
    "/rest/v1/marketplace_quote_requests",
    "/rest/v1/rpc/review_marketplace_medicine_offer",
    "/rest/v1/rpc/review_marketplace_seller_application",
    "/rest/v1/healthcare_provider_directory_v1",
    "/rest/v1/healthcare_entity_applications",
    "/rest/v1/healthcare_entity_messages",
    "/rest/v1/healthcare_entity_profiles",
    "/rest/v1/healthcare_appointments",
    "/rest/v1/healthcare_journey_public_v1",
    "/rest/v1/healthcare_journey_readiness_v1",
    "/rest/v1/healthcare_network_enrollments",
    "/rest/v1/healthcare_provider_contracts",
    "/rest/v1/healthcare_routing_requests",
    "/rest/v1/rpc/review_healthcare_entity_application",
    "/rest/v1/learning_catalog_v1",
    "/rest/v1/learning_courses",
    "/rest/v1/learning_lessons",
    "/rest/v1/learning_enrollments",
    "/rest/v1/learning_certificates",
    "/rest/v1/learning_career_paths",
    "/rest/v1/learning_career_path_courses",
    "/rest/v1/learning_profile_summary_v1",
    "/rest/v1/industry_opportunity_responses",
    "/rest/v1/patient_psp_applications",
    "/rest/v1/patient_program_applications",
    "/rest/v1/verified_medicine_product_filter_facets",
    "/rest/v1/verified_medicine_source_products",
    "/rest/v1/platform_related_navigation",
    "/rest/v1/medicine_requests",
  ],
  contributionForms: [
    "/rest/v1/medicine_catalog_submissions",
  ],
  workspaces: [
    "/rest/v1/beneficiaries",
    "/rest/v1/beneficiary_events",
    "/rest/v1/programs",
    "/rest/v1/program_events",
    "/rest/v1/support_requests",
    "/rest/v1/support_request_events",
    "/rest/v1/clinical_encounters",
    "/rest/v1/clinical_patient_timeline_v1",
    "/rest/v1/clinical_patients",
    "/rest/v1/clinical_prescription_items",
    "/rest/v1/clinical_prescriptions",
    "/rest/v1/clinical_queue_entries",
    "/rest/v1/clinical_results",
    "/rest/v1/clinical_service_orders",
    "/rest/v1/rpc/clinical_create_patient",
    "/rest/v1/rpc/clinical_search_accessible_patients",
    "/rest/v1/ngo_beneficiaries",
    "/rest/v1/ngo_budgets",
    "/rest/v1/ngo_medicine_requests",
    "/rest/v1/ngo_members",
    "/rest/v1/ngo_suppliers",
    "/rest/v1/pharmacy_branch_finance_summary",
    "/rest/v1/pharmacy_branch_members",
    "/rest/v1/pharmacy_branches",
    "/rest/v1/pharmacy_finance_entries",
    "/rest/v1/pharmacy_inventory_batches",
    "/rest/v1/pharmacy_inventory_items",
    "/rest/v1/pharmacy_inventory_movements",
    "/rest/v1/pharmacy_inventory_stock_summary",
    "/rest/v1/pharmacy_purchase_invoice_lines",
    "/rest/v1/pharmacy_purchase_invoices",
    "/rest/v1/pharmacy_sale_lines",
    "/rest/v1/pharmacy_sales",
    "/rest/v1/pharmacy_supplier_balance_summary",
    "/rest/v1/pharmacy_suppliers",
    "/rest/v1/pilot_decisions",
    "/rest/v1/pilot_deliverables",
    "/rest/v1/pilot_executive_summary",
    "/rest/v1/pilot_meetings",
    "/rest/v1/pilot_milestones",
    "/rest/v1/pilot_readiness_summary",
  ],
  adminLegacy: [
    "/rest/v1/notification_campaigns",
    "/rest/v1/community_comments",
    "/rest/v1/community_content_reports",
    "/rest/v1/community_safety_observations",
    "/rest/v1/company_messages",
    "/rest/v1/company_contributions",
    "/rest/v1/company_medicine_contributions",
    "/rest/v1/document_ocr_jobs",
    "/rest/v1/web_ingestion_candidates",
    "/rest/v1/web_ingestion_jobs",
    "/rest/v1/web_ingestion_sources",
    "/rest/v1/medicine_enrichment_import_queue",
    "/rest/v1/medicine_enrichment_import_queue_coverage",
    "/rest/v1/medicine_enrichment_source_coverage",
    "/rest/v1/medicine_enrichment_status_counts",
    "/rest/v1/medicine_enrichments",
    "/rest/v1/medicine_legacy_mappings",
    "/rest/v1/rpc/accept_medicine_import_queue_row",
    "/rest/v1/rpc/reject_medicine_import_queue_row",
    "/rest/v1/rpc/bulk_accept_medicine_import_queue_exact_matches",
    "/rest/v1/rpc/review_medicine_legacy_mapping",
    "/rest/v1/rpc/activate_platform_automation_rule",
    "/rest/v1/rpc/enqueue_due_platform_automation_jobs",
    "/rest/v1/rpc/database_storage_admin_health",
    "/rest/v1/rpc/register_reference_location",
    "/rest/v1/platform_approval_policies",
    "/rest/v1/platform_approval_summary_v1",
    "/rest/v1/platform_automation_health",
    "/rest/v1/platform_automation_jobs",
    "/rest/v1/platform_automation_queue_runs",
    "/rest/v1/platform_automation_rules",
    "/rest/v1/platform_connection_graph_edges",
    "/rest/v1/platform_connection_graph_nodes",
    "/rest/v1/industry_connection_graph_edges",
    "/rest/v1/industry_connection_graph_nodes",
    "/rest/v1/platform_governance_audit",
    "/rest/v1/platform_governance_summary_v1",
    "/rest/v1/platform_permissions",
    "/rest/v1/platform_role_definitions",
    "/rest/v1/platform_role_permissions",
    "/rest/v1/platform_settings",
    "/rest/v1/partnership_leads",
    "/rest/v1/organizations",
    "/rest/v1/organization_relationships",
    "/rest/v1/organization_impact_summary",
  ],
};

/** Already adapted to Appwrite or a bundled/local catalog — do not gate. */
export const ALREADY_WIRED_ENDPOINTS = [
  "/rest/v1/rpc/search_medicine_encyclopedia_v4",
  "/rest/v1/rpc/search_medicines_catalog",
  "/rest/v1/rpc/company_medicine_portfolio_page",
  "/rest/v1/rpc/company_profile_directory_page",
  "/rest/v1/company_directory_profiles_v2",
  "/rest/v1/medicines",
  "/rest/v1/medicine_encyclopedia_products_v2",
  "/rest/v1/medicine_encyclopedia_facets_v2",
  "/rest/v1/medicine_encyclopedia_facets_v4",
  "/rest/v1/medicine_search_facets_cache_v1",
  "/rest/v1/industry_company_profiles",
] as const;

export function isLegacySurfaceEnabled(surface: LegacySupabaseSurface): boolean {
  return LEGACY_SUPABASE_SURFACES[surface] === true;
}

export function matchLegacySupabaseSurface(path: string): LegacySupabaseSurface | null {
  const normalized = String(path || "").split("?")[0];
  for (const [surface, endpoints] of Object.entries(LEGACY_SUPABASE_ENDPOINTS) as Array<[
    LegacySupabaseSurface,
    readonly string[],
  ]>) {
    if (endpoints.some((endpoint) => normalized === endpoint || normalized.startsWith(`${endpoint}/`))) {
      return surface;
    }
  }
  return null;
}

export function isAlreadyWiredEndpoint(path: string): boolean {
  const normalized = String(path || "").split("?")[0];
  return ALREADY_WIRED_ENDPOINTS.some((endpoint) => normalized === endpoint || normalized.startsWith(`${endpoint}/`));
}

export function shouldCallLegacySupabase(path: string): boolean {
  const surface = matchLegacySupabaseSurface(path);
  if (!surface) return true;
  return isLegacySurfaceEnabled(surface);
}
