import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  crmRequest,
  moneyToMinor,
  type CrmAccess,
  type CrmPage,
  type CrmRecord,
  type CrmResource,
} from "@/lib/company-crm";

const names: Record<CrmResource, string> = {
  accounts: "Key accounts",
  products: "Products",
  visits: "Visits",
  invoices: "Invoices",
  payments: "Payments",
  stock: "Stock movements",
  attendance: "Attendance",
};
type Field = {
  name: string;
  label: string;
  type?: string;
  options?: string[];
  reference?: CrmResource | "members";
  optional?: boolean;
};
const forms: Record<
  CrmResource,
  { action: string; role: string; label: string; fields: Field[] }
> = {
  accounts: {
    action: "crm_create_account",
    role: "crm_sales",
    label: "Add account",
    fields: [
      { name: "name", label: "Account name" },
      {
        name: "account_type",
        label: "Account type",
        options: ["doctor", "pharmacy", "hospital", "distributor"],
      },
      { name: "area", label: "Area", optional: true },
      { name: "email", label: "Contact email", type: "email", optional: true },
      { name: "phone", label: "Contact phone", optional: true },
    ],
  },
  products: {
    action: "crm_create_product",
    role: "crm_inventory",
    label: "Add product",
    fields: [
      { name: "name", label: "Product name" },
      { name: "sku", label: "Product code" },
      { name: "disease_area", label: "Disease area", optional: true },
      {
        name: "currency",
        label: "Currency",
        options: ["EGP", "USD", "EUR", "SAR", "AED"],
      },
      { name: "unit_price", label: "Unit price", type: "money" },
    ],
  },
  visits: {
    action: "crm_plan_visit",
    role: "crm_rep",
    label: "Plan visit",
    fields: [
      { name: "account_id", label: "Account", reference: "accounts" },
      { name: "scheduled_date", label: "Visit date", type: "date" },
      {
        name: "assigned_user_id",
        label: "Representative (blank means me)",
        reference: "members",
        optional: true,
      },
      { name: "notes", label: "Visit notes", optional: true },
    ],
  },
  invoices: {
    action: "crm_create_invoice",
    role: "crm_finance",
    label: "Create invoice",
    fields: [
      { name: "account_id", label: "Account", reference: "accounts" },
      { name: "product_id", label: "Product", reference: "products" },
      { name: "quantity", label: "Quantity", type: "number" },
      { name: "tax", label: "Tax amount in product currency", type: "money" },
      { name: "due_date", label: "Due date", type: "date" },
    ],
  },
  payments: {
    action: "crm_record_payment",
    role: "crm_finance",
    label: "Record payment",
    fields: [
      { name: "invoice_id", label: "Invoice", reference: "invoices" },
      { name: "amount", label: "Amount in invoice currency", type: "money" },
      { name: "reference", label: "Payment reference" },
    ],
  },
  stock: {
    action: "crm_move_stock",
    role: "crm_inventory",
    label: "Record stock movement",
    fields: [
      { name: "product_id", label: "Product", reference: "products" },
      {
        name: "quantity_delta",
        label: "Units added (+) or removed (−)",
        type: "number",
      },
      { name: "reason", label: "Reason" },
    ],
  },
  attendance: {
    action: "crm_check_in",
    role: "crm_rep",
    label: "Check in",
    fields: [],
  },
};
const columns: Record<CrmResource, string[]> = {
  accounts: ["name", "account_type", "area", "email", "phone"],
  products: [
    "name",
    "sku",
    "disease_area",
    "currency",
    "unit_price_minor",
    "stock_units",
  ],
  visits: ["account_name", "user_name", "scheduled_date", "status", "notes"],
  invoices: [
    "account_name",
    "currency",
    "total_minor",
    "paid_minor",
    "balance_minor",
    "due_date",
  ],
  payments: ["invoice_id", "currency", "amount_minor", "reference"],
  stock: ["product_name", "quantity_delta", "reason"],
  attendance: ["user_name", "checked_in_at", "checked_out_at"],
};
function ReferenceField({
  companyId,
  field,
}: {
  companyId: string;
  field: Field;
}) {
  const [rows, setRows] = useState<CrmRecord[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [after, setAfter] = useState<string | undefined>(),
    [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void crmRequest<CrmPage>(
      field.reference === "members" ? "crm_assignable_members" : "crm_list",
      companyId,
      { resource: field.reference, after },
    )
      .then((p) => {
        if (active) {
          setRows((prior) => (after ? [...prior, ...p.records] : p.records));
          setCursor(p.next_cursor);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId, field.reference, after]);
  return (
    <div>
      <select
        name={field.name}
        required={!field.optional}
        className="w-full rounded border bg-background p-2"
        defaultValue=""
      >
        <option value="">
          {field.optional ? "Use my account" : "Select an option"}
        </option>
        {rows.map((r) => (
          <option key={r.id} value={r.id}>
            {String(
              r.name ||
                (field.reference === "invoices"
                  ? `Invoice ${r.id.slice(0, 8)} · ${r.currency} ${Number(r.balance_minor) / 100}`
                  : r.id),
            )}
          </option>
        ))}
      </select>
      {loading && <p role="status">Loading choices…</p>}
      {error && <p role="alert">{error}</p>}
      {cursor && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => setAfter(cursor)}
        >
          More choices
        </Button>
      )}
    </div>
  );
}
export function CompanyCrm({ companyId }: { companyId: string }) {
  const [access, setAccess] = useState<CrmAccess | null>(null),
    [resource, setResource] = useState<CrmResource>("accounts"),
    [page, setPage] = useState<CrmPage>({ records: [], next_cursor: null }),
    [after, setAfter] = useState<string | undefined>(),
    [refresh, setRefresh] = useState(0),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false);
  const alive = useRef(true),
    operation = useRef(false);
  const pendingRequest = useRef<{ signature: string; id: string } | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void crmRequest<CrmAccess>("crm_capabilities", companyId)
      .then((a) => {
        if (active) {
          setAccess(a);
          setResource(a.resources[0] || "accounts");
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId]);
  useEffect(() => {
    let active = true;
    setPage({ records: [], next_cursor: null });
    if (!access?.resources.includes(resource)) return;
    setLoading(true);
    setError("");
    void crmRequest<CrmPage>("crm_list", companyId, { resource, after })
      .then((p) => {
        if (active) setPage(p);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [companyId, access, resource, after, refresh]);
  const manager = access?.roles.includes("crm_manager"),
    config = forms[resource];
  const canCreate =
    manager ||
    access?.roles.includes(config.role) ||
    (resource === "visits" && access?.roles.includes("crm_sales")) ||
    (resource === "attendance" && access?.roles.includes("crm_hr"));
  async function mutate(action: string, payload: Record<string, unknown>) {
    if (operation.current) return false;
    operation.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const signature = JSON.stringify({ action, payload });
    if (pendingRequest.current?.signature !== signature)
      pendingRequest.current = { signature, id: crypto.randomUUID() };
    try {
      const result = await crmRequest<{ id: string }>(action, companyId, {
        ...payload,
        request_id: pendingRequest.current.id,
      });
      if (!result.id)
        throw new Error("Save was not confirmed. Refresh before retrying.");
      pendingRequest.current = null;
      if (alive.current) {
        setNotice("Saved successfully.");
        setAfter(undefined);
        setRefresh((v) => v + 1);
      }
      return true;
    } catch (e) {
      if (alive.current)
        setError(
          e instanceof Error
            ? e.message
            : "Save could not be confirmed. Refresh before retrying.",
        );
      return false;
    } finally {
      operation.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      data = Object.fromEntries(new FormData(form));
    const payload: Record<string, unknown> = { ...data };
    try {
      if (resource === "products")
        payload.unit_price_minor = moneyToMinor(String(data.unit_price));
      if (resource === "invoices") {
        payload.lines = [
          { product_id: data.product_id, quantity: Number(data.quantity) },
        ];
        payload.tax_minor = moneyToMinor(String(data.tax));
      }
      if (resource === "payments")
        payload.amount_minor = moneyToMinor(String(data.amount));
      if (resource === "stock")
        payload.quantity_delta = Number(data.quantity_delta);
      if (await mutate(config.action, payload)) form.reset();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Check the entered values.",
      );
    }
  }
  return (
    <section className="space-y-4 rounded-xl border p-4 sm:p-6">
      <div>
        <h2 className="text-2xl font-semibold">Company CRM</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage business accounts and daily operations. Keep patient
          information out of CRM notes.
        </p>
      </div>
      {error && (
        <p role="alert" className="rounded border p-3">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {loading && <p role="status">Loading CRM…</p>}
      {access && !access.resources.length && (
        <p>Your company manager needs to assign a CRM role.</p>
      )}
      {!!access?.resources.length && (
        <>
          <label className="block">
            View
            <select
              value={resource}
              disabled={busy}
              onChange={(e) => {
                setResource(e.target.value as CrmResource);
                setAfter(undefined);
                setNotice("");
              }}
              className="ml-2 rounded border bg-background p-2"
            >
              {access.resources.map((k) => (
                <option key={k} value={k}>
                  {names[k]}
                </option>
              ))}
            </select>
          </label>
          {canCreate && (
            <form
              key={resource + refresh}
              onSubmit={submit}
              className="space-y-4 rounded-lg bg-muted/40 p-4"
            >
              <h3 className="font-semibold">{config.label}</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                {config.fields
                  .filter(
                    (field) =>
                      field.reference !== "members" ||
                      manager ||
                      access.roles.includes("crm_sales"),
                  )
                  .map((field) => (
                    <label key={field.name} className="block space-y-1 text-sm">
                      <span>
                        {field.label}
                        {!field.optional && " *"}
                      </span>
                      {field.reference ? (
                        <ReferenceField companyId={companyId} field={field} />
                      ) : field.options ? (
                        <select
                          name={field.name}
                          className="w-full rounded border bg-background p-2"
                        >
                          {field.options.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          name={field.name}
                          type={
                            field.type === "money"
                              ? "text"
                              : field.type || "text"
                          }
                          inputMode={
                            field.type === "money" ? "decimal" : undefined
                          }
                          required={!field.optional}
                          maxLength={field.name === "notes" ? 2000 : 256}
                          step={field.type === "number" ? 1 : undefined}
                          className="w-full rounded border bg-background p-2"
                        />
                      )}
                    </label>
                  ))}
              </div>
              <Button disabled={busy || loading} type="submit">
                {busy ? "Saving…" : config.label}
              </Button>
              {resource === "invoices" && (
                <p className="text-sm text-muted-foreground">
                  Invoice amounts use the saved product price. Creating an
                  invoice does not move stock.
                </p>
              )}
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="pb-2 text-left">
                {names[resource]} · Up to 25 records per page
              </caption>
              <thead>
                <tr>
                  {columns[resource].map((k) => (
                    <th key={k} scope="col" className="p-2 text-left">
                      {k.replace(/_minor$/, "").replaceAll("_", " ")}
                    </th>
                  ))}
                  <th scope="col" className="p-2">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody>
                {page.records.map((row) => (
                  <tr key={row.id} className="border-t">
                    {columns[resource].map((k) => (
                      <td key={k} className="p-2">
                        {k.endsWith("_minor")
                          ? row[k] === null
                            ? "—"
                            : (Number(row[k]) / 100).toFixed(2)
                          : String(row[k] ?? "—")}
                      </td>
                    ))}
                    <td className="p-2">
                      {resource === "visits" &&
                        row.status === "planned" &&
                        (manager ||
                          row.assigned_user_id === access.user_id) && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void mutate("crm_complete_visit", {
                                record_id: row.id,
                              })
                            }
                          >
                            Complete visit
                          </Button>
                        )}
                      {resource === "attendance" &&
                        !row.checked_out_at &&
                        row.user_id === access.user_id && (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void mutate("crm_check_out", {
                                record_id: row.id,
                              })
                            }
                          >
                            Check out
                          </Button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loading && !error && !page.records.length && (
            <p>No records on this page.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy || loading}
              onClick={() => {
                setAfter(undefined);
                setRefresh((v) => v + 1);
              }}
            >
              Refresh / first page
            </Button>
            {page.next_cursor && (
              <Button
                variant="outline"
                disabled={busy || loading}
                onClick={() => setAfter(page.next_cursor!)}
              >
                Next page
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
