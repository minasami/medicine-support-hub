/**
 * Company workspace membership, read from the AWS Phase 2 API.
 *
 * A verified supplier-representative row is the membership: approving a company claim writes the supplier
 * profile and that row in the same request, so this reads the same tables the B2B ordering routes use. It
 * replaces the retired Appwrite provision-company-workspace function, which the Cognito sign-in can no
 * longer call.
 */
import { phase2 } from "@/lib/aws-phase2/client";

export type ProvisionedCompany = {
  id: string;
  organization_id: string;
  company_slug: string;
  display_name: string;
  verification_status: string;
  is_public: boolean;
  role: string;
};

type SupplierRole = {
  company_slug: string;
  company_name: string;
  is_orderable: boolean;
  status: string;
};

export async function loadProvisionedCompanyWorkspace(): Promise<
  | { available: false }
  | { available: true; companies: ProvisionedCompany[]; memberships: { organization_id: string; role: string }[] }
> {
  try {
    const me = await phase2().request<{ supplier_roles?: SupplierRole[] }>("/v2/b2b/me");
    const roles = Array.isArray(me?.supplier_roles) ? me.supplier_roles : [];
    const companies = roles
      .filter((role) => role.status === "verified" && Boolean(role.company_slug))
      .map((role) => ({
        id: role.company_slug,
        organization_id: role.company_slug,
        company_slug: role.company_slug,
        display_name: role.company_name || role.company_slug,
        verification_status: role.status,
        is_public: Boolean(role.is_orderable),
        role: "company_rep",
      }));
    const memberships = companies.map((company) => ({ organization_id: company.organization_id, role: company.role }));
    return { available: true, companies, memberships };
  } catch {
    return { available: false };
  }
}
