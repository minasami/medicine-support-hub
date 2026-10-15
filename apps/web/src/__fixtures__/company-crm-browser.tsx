// Browser-only fixture: synthetic data, no Appwrite calls or credentials.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { CompanyCrm } from "../components/company-crm";

let failNext = false;
let activeRole = "crm_manager";
const requests: Array<{
  action: string;
  companyId: string;
  payload: Record<string, unknown>;
}> = [];
const saved: Record<string, Record<string, unknown>[]> = {};
const resources = [
  "accounts",
  "products",
  "visits",
  "invoices",
  "payments",
  "stock",
  "attendance",
];
export async function fixtureRequest<T>(
  action: string,
  companyId: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  requests.push({ action, companyId, payload });
  window.dispatchEvent(new Event("crm-fixture-update"));
  await new Promise((resolve) => setTimeout(resolve, 80));
  if (action === "crm_capabilities")
    return {
      resources:
        activeRole === "crm_manager"
          ? resources
          : ["accounts", "products", "visits", "attendance"],
      roles: [activeRole],
      user_id: "synthetic_rep",
    } as T;
  if (action === "crm_assignable_members")
    return {
      records: [{ id: "synthetic_rep", name: "Synthetic representative" }],
      next_cursor: null,
    } as T;
  if (action === "crm_list") {
    const base: Record<string, unknown>[] =
      payload.resource === "accounts"
        ? [
            {
              id: "account",
              name:
                companyId === "company_a"
                  ? "Synthetic pharmacy A"
                  : "Synthetic pharmacy B",
              account_type: "pharmacy",
              area: "Synthetic area",
              email: "contact@example.test",
              phone: "Test contact",
            },
          ]
        : payload.resource === "products"
          ? [
              {
                id: "product",
                name: "Synthetic product",
                sku: "TEST-001",
                disease_area: "Synthetic category",
                currency: "EGP",
                unit_price_minor: 1050,
                stock_units: 10,
              },
            ]
          : payload.resource === "invoices"
            ? [
                {
                  id: "invoice",
                  account_id: "account",
                  account_name: "Synthetic pharmacy",
                  currency: "EGP",
                  total_minor: 10000,
                  paid_minor: 0,
                  balance_minor: 10000,
                  due_date: "2026-10-20",
                },
              ]
            : [];
    return {
      records: [...base, ...(saved[`${companyId}:${payload.resource}`] || [])],
      next_cursor: null,
    } as T;
  }
  if (failNext) {
    failNext = false;
    throw new Error("Synthetic uncertain save. Refresh before retrying.");
  }
  if (action === "crm_create_account") {
    const key = `${companyId}:accounts`;
    saved[key] = [
      ...(saved[key] || []),
      { id: payload.request_id, ...payload },
    ];
  }
  return { id: payload.request_id || "synthetic_receipt" } as T;
}
function Fixture() {
  const [company, setCompany] = useState("company_a");
  const [role, setRole] = useState("crm_manager");
  const [, redraw] = useState(0);
  useEffect(() => {
    const update = () => redraw((n) => n + 1);
    window.addEventListener("crm-fixture-update", update);
    return () => window.removeEventListener("crm-fixture-update", update);
  }, []);
  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4">
      <h1 className="text-2xl font-semibold">CRM browser checks</h1>
      <p>Synthetic preview. No live company data or backend access.</p>
      <div className="flex flex-wrap gap-3">
        <button
          className="rounded border p-2"
          onClick={() =>
            setCompany((c) => (c === "company_a" ? "company_b" : "company_a"))
          }
        >
          Switch test company
        </button>
        <button
          className="rounded border p-2"
          onClick={() => {
            failNext = true;
          }}
        >
          Simulate next save error
        </button>
        <label>
          Test role
          <select
            className="ml-2 rounded border p-2"
            value={role}
            onChange={(e) => {
              activeRole = e.target.value;
              setRole(e.target.value);
            }}
          >
            <option value="crm_manager">Manager</option>
            <option value="crm_rep">Representative</option>
          </select>
        </label>
      </div>
      <CompanyCrm key={`${company}:${role}`} companyId={company} />
      <details>
        <summary>Request history</summary>
        <pre
          data-testid="request-history"
          className="whitespace-pre-wrap break-all text-xs"
        >
          {JSON.stringify(requests, null, 2)}
        </pre>
      </details>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
