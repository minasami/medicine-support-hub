export const CRM_INVOICE_LINES_MAX = 12000;
const common = [
  ["company_profile_id", 36, true],
  ["created_by", 36, true],
];
const token = ["mutation_token", 36, false];
const company = ["company_records", ["company_profile_id"]];
export const crmSchema = [
  {
    id: "crm_accounts",
    fields: [
      ...common,
      ["name", 256, true],
      ["account_type", 32, true],
      ["area", 128, false],
      ["email", 256, false],
      ["phone", 64, false],
    ],
    indexes: [company],
  },
  {
    id: "crm_products",
    fields: [
      ...common,
      ["name", 256, true],
      ["sku", 128, true],
      ["disease_area", 128, false],
      ["currency", 3, true],
      ["unit_price_minor", "integer", true],
      ["stock_units", "integer", true],
      token,
    ],
    indexes: [company],
  },
  {
    id: "crm_visits",
    fields: [
      ...common,
      ["account_id", 36, true],
      ["assigned_user_id", 36, true],
      ["scheduled_date", 10, true],
      ["status", 32, true],
      ["notes", 2000, false],
      ["completed_at", 64, false],
      token,
    ],
    indexes: [
      company,
      ["company_assignee", ["company_profile_id", "assigned_user_id"]],
    ],
  },
  {
    id: "crm_invoices",
    fields: [
      ...common,
      ["account_id", 36, true],
      ["currency", 3, true],
      ["lines_json", CRM_INVOICE_LINES_MAX, true],
      ["subtotal_minor", "integer", true],
      ["tax_minor", "integer", true],
      ["total_minor", "integer", true],
      ["paid_minor", "integer", true],
      ["due_date", 10, true],
      token,
    ],
    indexes: [company],
  },
  {
    id: "crm_payments",
    fields: [
      ...common,
      ["invoice_id", 36, true],
      ["currency", 3, true],
      ["amount_minor", "integer", true],
      ["reference", 256, true],
    ],
    indexes: [company],
  },
  {
    id: "crm_stock_movements",
    fields: [
      ...common,
      ["product_id", 36, true],
      ["quantity_delta", "integer", true],
      ["reason", 256, true],
    ],
    indexes: [company],
  },
  {
    id: "crm_attendance",
    fields: [
      ...common,
      ["user_id", 36, true],
      ["checked_in_at", 64, true],
      ["checked_out_at", 64, false],
      token,
    ],
    indexes: [company, ["company_user", ["company_profile_id", "user_id"]]],
  },
  {
    id: "crm_audit_events",
    fields: [
      ["company_profile_id", 36, true],
      ["actor_user_id", 36, true],
      ["action", 64, true],
      ["record_id", 36, true],
      ["occurred_at", 64, true],
    ],
    indexes: [company],
  },
];
