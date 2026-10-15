import { randomUUID, createHash } from "node:crypto";
import { CRM_INVOICE_LINES_MAX } from "./crm-schema.js";

export const CRM_COLLECTIONS = Object.freeze({
  accounts: "crm_accounts",
  products: "crm_products",
  visits: "crm_visits",
  invoices: "crm_invoices",
  payments: "crm_payments",
  stock: "crm_stock_movements",
  attendance: "crm_attendance",
});
const access = {
  accounts: ["crm_sales", "crm_finance", "crm_rep"],
  products: ["crm_sales", "crm_finance", "crm_inventory", "crm_rep"],
  visits: ["crm_sales", "crm_rep"],
  invoices: ["crm_sales", "crm_finance"],
  payments: ["crm_finance"],
  stock: ["crm_inventory"],
  attendance: ["crm_hr", "crm_rep"],
};
class Failure extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new Failure(status, message);
};
const q = (method, attribute, values) =>
  JSON.stringify({ method, ...(attribute ? { attribute } : {}), values });
const eq = (attribute, value) => q("equal", attribute, [value]);
const str = (v, max, required = true) => {
  if (typeof v !== "string" || v.trim().length > max || (required && !v.trim()))
    fail(400, "Complete the required fields.");
  return v.trim();
};
const id = (v) => {
  const r = str(v, 36);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(r)) fail(400, "Invalid identifier.");
  return r;
};
const integer = (v, min = 0, max = 1_000_000_000) => {
  if (!Number.isSafeInteger(v) || v < min || v > max)
    fail(400, "Enter a whole number within the allowed range.");
  return v;
};
const choice = (v, values) => {
  if (!values.includes(v)) fail(400, "Unsupported value.");
  return v;
};
const date = (v) => {
  const r = str(v, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(r) ||
    !Number.isFinite(Date.parse(r)) ||
    new Date(r).toISOString().slice(0, 10) !== r
  )
    fail(400, "Enter a valid date.");
  return r;
};
const fields = {
  accounts: ["name", "account_type", "area", "email", "phone"],
  products: [
    "name",
    "sku",
    "disease_area",
    "currency",
    "unit_price_minor",
    "stock_units",
  ],
  visits: [
    "account_id",
    "assigned_user_id",
    "scheduled_date",
    "status",
    "notes",
    "completed_at",
  ],
  invoices: [
    "account_id",
    "currency",
    "lines_json",
    "subtotal_minor",
    "tax_minor",
    "total_minor",
    "paid_minor",
    "due_date",
  ],
  payments: ["invoice_id", "currency", "amount_minor", "reference"],
  stock: ["product_id", "quantity_delta", "reason"],
  attendance: ["user_id", "checked_in_at", "checked_out_at"],
};
function view(kind, row) {
  return {
    id: row.$id,
    created_at: row.$createdAt,
    ...Object.fromEntries(fields[kind].map((k) => [k, row[k] ?? null])),
    ...(kind === "invoices"
      ? { balance_minor: row.total_minor - row.paid_minor }
      : {}),
  };
}

// All CRM records have no direct browser ACLs. Every access passes through this service.
export function createCrmService(deps) {
  async function context(companyId, user) {
    const company = await deps.get("partner_companies", id(companyId));
    if (company.status !== "verified" || !company.team_id)
      fail(403, "Verified company access is required.");
    const roles = await deps.memberRoles(id(company.team_id), user);
    if (!roles.length) fail(403, "Confirmed company membership is required.");
    return { company, roles, user };
  }
  const manager = (c) => c.roles.includes("crm_manager");
  const allowed = (c, kind) =>
    manager(c) || access[kind].some((r) => c.roles.includes(r));
  const requireRole = (c, roles) => {
    if (!manager(c) && !roles.some((r) => c.roles.includes(r)))
      fail(403, "Your company role does not allow this action.");
  };
  async function owned(kind, recordId, c, tx) {
    const row = await deps.get(CRM_COLLECTIONS[kind], id(recordId), tx);
    if (row.company_profile_id !== c.company.$id)
      fail(403, "This record belongs to another company.");
    return row;
  }
  async function transaction(work) {
    const tx = (await deps.begin()).$id;
    try {
      const result = await work(tx);
      await deps.commit(tx);
      return result;
    } catch (e) {
      await deps.rollback(tx).catch(() => {});
      if (!(e instanceof Failure) && (e.status === 409 || e.code === 409))
        fail(
          409,
          "The record changed or this request was already saved. Refresh before retrying.",
        );
      throw e;
    }
  }
  async function lock(kind, recordId, c, tx) {
    await owned(kind, recordId, c); // Check ownership before staging a change.
    await deps.update(
      CRM_COLLECTIONS[kind],
      recordId,
      { mutation_token: randomUUID() },
      [],
      tx,
    );
    return owned(kind, recordId, c, tx);
  }
  async function save(kind, data, c, requestId, tx) {
    const row = await deps.create(
      CRM_COLLECTIONS[kind],
      id(requestId),
      { ...data, company_profile_id: c.company.$id, created_by: c.user },
      [],
      tx,
    );
    await deps.create(
      "crm_audit_events",
      randomUUID(),
      {
        company_profile_id: c.company.$id,
        actor_user_id: c.user,
        action: "create_" + kind,
        record_id: row.$id,
        occurred_at: new Date().toISOString(),
      },
      [],
      tx,
    );
    return { id: row.$id };
  }
  async function audit(c, action, recordId, tx) {
    await deps.create(
      "crm_audit_events",
      randomUUID(),
      {
        company_profile_id: c.company.$id,
        actor_user_id: c.user,
        action,
        record_id: recordId,
        occurred_at: new Date().toISOString(),
      },
      [],
      tx,
    );
  }
  return async (body, user) => {
    const c = await context(body.company_profile_id, user);
    const action = body.action;
    if (action === "crm_capabilities")
      return {
        resources: Object.keys(access).filter((kind) => allowed(c, kind)),
        roles: c.roles.filter((r) => r.startsWith("crm_")),
        user_id: user,
      };
    if (action === "crm_assignable_members") {
      requireRole(c, ["crm_sales"]);
      const queries = [q("limit", null, [26]), q("orderAsc", null, ["$id"])];
      if (body.after) queries.push(q("cursorAfter", null, [id(body.after)]));
      const result = await deps.members(c.company.team_id, queries);
      return {
        records: result.memberships
          .slice(0, 25)
          .filter(
            (m) =>
              m.confirm === true &&
              m.roles.some((r) =>
                ["crm_manager", "crm_sales", "crm_rep"].includes(r),
              ),
          )
          .map((m) => ({ id: m.userId, name: m.userName || "Team member" })),
        next_cursor:
          result.memberships.length > 25 ? result.memberships[24].$id : null,
      };
    }
    if (action === "crm_list") {
      const kind = choice(body.resource, Object.keys(CRM_COLLECTIONS));
      if (!allowed(c, kind))
        fail(403, "Your company role does not allow this view.");
      const queries = [
        eq("company_profile_id", c.company.$id),
        q("orderAsc", null, ["$id"]),
        q("limit", null, [26]),
      ];
      if (kind === "visits" && !manager(c) && !c.roles.includes("crm_sales"))
        queries.push(eq("assigned_user_id", user));
      if (kind === "attendance" && !manager(c) && !c.roles.includes("crm_hr"))
        queries.push(eq("user_id", user));
      if (body.after) {
        const cursor = await owned(kind, body.after, c);
        if (
          kind === "visits" &&
          !manager(c) &&
          !c.roles.includes("crm_sales") &&
          cursor.assigned_user_id !== user
        )
          fail(403, "Invalid cursor.");
        if (
          kind === "attendance" &&
          !manager(c) &&
          !c.roles.includes("crm_hr") &&
          cursor.user_id !== user
        )
          fail(403, "Invalid cursor.");
        queries.push(q("cursorAfter", null, [cursor.$id]));
      }
      const result = await deps.list(CRM_COLLECTIONS[kind], queries);
      const records = result.documents
        .slice(0, 25)
        .map((row) => view(kind, row));
      const related =
        kind === "visits" || kind === "invoices"
          ? { field: "account_id", kind: "accounts", label: "account_name" }
          : kind === "stock"
            ? { field: "product_id", kind: "products", label: "product_name" }
            : null;
      if (related && records.length) {
        const ids = [...new Set(records.map((row) => row[related.field]))];
        const refs = await deps.list(CRM_COLLECTIONS[related.kind], [
          eq("company_profile_id", c.company.$id),
          q("equal", "$id", ids),
          q("limit", null, [25]),
        ]);
        const labels = new Map(
          refs.documents.map((row) => [row.$id, row.name]),
        );
        for (const row of records)
          row[related.label] =
            labels.get(row[related.field]) || "Unavailable account / product";
      }
      if ((kind === "attendance" || kind === "visits") && records.length) {
        const field = kind === "attendance" ? "user_id" : "assigned_user_id";
        const ids = [...new Set(records.map((row) => row[field]))];
        const members = await deps.members(c.company.team_id, [
          q("equal", "userId", ids),
          q("limit", null, [25]),
        ]);
        const names = new Map(
          members.memberships
            .filter((m) => m.confirm === true)
            .map((m) => [m.userId, m.userName || "Team member"]),
        );
        for (const row of records)
          row.user_name = names.get(row[field]) || "Former team member";
      }
      return {
        records,
        next_cursor:
          result.documents.length > 25 ? result.documents[24].$id : null,
      };
    }
    const requestId = id(body.request_id);
    if (action === "crm_create_account") {
      requireRole(c, ["crm_sales"]);
      const data = {
        name: str(body.name, 256),
        account_type: choice(body.account_type, [
          "doctor",
          "pharmacy",
          "hospital",
          "distributor",
        ]),
        area: str(body.area ?? "", 128, false),
        email: str(body.email ?? "", 256, false),
        phone: str(body.phone ?? "", 64, false),
      };
      if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email))
        fail(400, "Enter a valid contact email.");
      return transaction((tx) => save("accounts", data, c, requestId, tx));
    }
    if (action === "crm_create_product") {
      requireRole(c, ["crm_inventory"]);
      const currency = choice(str(body.currency, 3).toUpperCase(), [
        "EGP",
        "USD",
        "EUR",
        "SAR",
        "AED",
      ]);
      const data = {
        name: str(body.name, 256),
        sku: str(body.sku, 128),
        disease_area: str(body.disease_area ?? "", 128, false),
        currency,
        unit_price_minor: integer(body.unit_price_minor),
        stock_units: 0,
      };
      return transaction((tx) => save("products", data, c, requestId, tx));
    }
    if (action === "crm_plan_visit") {
      requireRole(c, ["crm_sales", "crm_rep"]);
      const assigned = body.assigned_user_id ? id(body.assigned_user_id) : user;
      if (assigned !== user) requireRole(c, ["crm_sales"]);
      const assigneeRoles = await deps.memberRoles(c.company.team_id, assigned);
      if (
        !assigneeRoles.some((r) =>
          ["crm_manager", "crm_sales", "crm_rep"].includes(r),
        )
      )
        fail(403, "Assign visits to a confirmed field-team member.");
      await owned("accounts", body.account_id, c);
      return transaction((tx) =>
        save(
          "visits",
          {
            account_id: id(body.account_id),
            assigned_user_id: assigned,
            scheduled_date: date(body.scheduled_date),
            status: "planned",
            notes: str(body.notes ?? "", 2000, false),
          },
          c,
          requestId,
          tx,
        ),
      );
    }
    if (action === "crm_complete_visit") {
      requireRole(c, ["crm_sales", "crm_rep"]);
      const initial = await owned("visits", body.record_id, c);
      if (!manager(c) && initial.assigned_user_id !== user)
        fail(
          403,
          "Only the assigned representative or CRM manager can complete this visit.",
        );
      return transaction(async (tx) => {
        const row = await lock("visits", initial.$id, c, tx);
        if (row.status !== "planned")
          fail(409, "This visit is already completed.");
        await deps.update(
          CRM_COLLECTIONS.visits,
          row.$id,
          {
            status: "completed",
            completed_at: new Date().toISOString(),
            notes: str(body.notes ?? row.notes ?? "", 2000, false),
          },
          [],
          tx,
        );
        await audit(c, "complete_visit", row.$id, tx);
        return { id: row.$id };
      });
    }
    if (action === "crm_create_invoice") {
      requireRole(c, ["crm_finance"]);
      await owned("accounts", body.account_id, c);
      if (
        !Array.isArray(body.lines) ||
        !body.lines.length ||
        body.lines.length > 20
      )
        fail(400, "An invoice requires 1 to 20 product lines.");
      let subtotal = 0,
        currency;
      const lines = [];
      for (const item of body.lines) {
        const product = await owned("products", item.product_id, c),
          quantity = integer(item.quantity, 1, 1000000);
        if (currency && currency !== product.currency)
          fail(400, "Invoice products must use the same currency.");
        currency = product.currency;
        subtotal += quantity * product.unit_price_minor;
        integer(subtotal);
        lines.push({
          product_id: product.$id,
          name: product.name,
          quantity,
          unit_price_minor: product.unit_price_minor,
        });
      }
      const tax = integer(body.tax_minor);
      integer(subtotal + tax);
      const lines_json = JSON.stringify(lines);
      if (lines_json.length > CRM_INVOICE_LINES_MAX)
        fail(400, "Invoice details are too long. Use fewer lines.");
      return transaction((tx) =>
        save(
          "invoices",
          {
            account_id: id(body.account_id),
            currency,
            lines_json,
            subtotal_minor: subtotal,
            tax_minor: tax,
            total_minor: subtotal + tax,
            paid_minor: 0,
            due_date: date(body.due_date),
          },
          c,
          requestId,
          tx,
        ),
      );
    }
    if (action === "crm_record_payment") {
      requireRole(c, ["crm_finance"]);
      const amount = integer(body.amount_minor, 1),
        reference = str(body.reference, 256);
      await owned("invoices", body.invoice_id, c);
      return transaction(async (tx) => {
        const invoice = await lock("invoices", body.invoice_id, c, tx);
        if (amount > invoice.total_minor - invoice.paid_minor)
          fail(409, "Payment exceeds the outstanding balance.");
        const result = await save(
          "payments",
          {
            invoice_id: invoice.$id,
            currency: invoice.currency,
            amount_minor: amount,
            reference,
          },
          c,
          requestId,
          tx,
        );
        await deps.update(
          CRM_COLLECTIONS.invoices,
          invoice.$id,
          { paid_minor: invoice.paid_minor + amount },
          [],
          tx,
        );
        return result;
      });
    }
    if (action === "crm_move_stock") {
      requireRole(c, ["crm_inventory"]);
      const delta = integer(body.quantity_delta, -1000000, 1000000);
      if (!delta) fail(400, "Stock movement must be nonzero.");
      const reason = str(body.reason, 256);
      await owned("products", body.product_id, c);
      return transaction(async (tx) => {
        const product = await lock("products", body.product_id, c, tx);
        const stock = product.stock_units + delta;
        if (stock < 0) fail(409, "Insufficient stock.");
        integer(stock);
        const result = await save(
          "stock",
          { product_id: product.$id, quantity_delta: delta, reason },
          c,
          requestId,
          tx,
        );
        await deps.update(
          CRM_COLLECTIONS.products,
          product.$id,
          { stock_units: stock },
          [],
          tx,
        );
        return result;
      });
    }
    if (action === "crm_check_in") {
      requireRole(c, ["crm_rep", "crm_hr"]);
      // One immutable daily attendance identifier prevents competing duplicate check-ins.
      const day = new Intl.DateTimeFormat("en-CA", {
        timeZone: process.env.CRM_TIMEZONE || "Africa/Cairo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      const attendanceId = createHash("sha256")
        .update(c.company.$id + "/" + user + "/" + day)
        .digest("hex")
        .slice(0, 36);
      return transaction((tx) =>
        save(
          "attendance",
          { user_id: user, checked_in_at: new Date().toISOString() },
          c,
          attendanceId,
          tx,
        ),
      );
    }
    if (action === "crm_check_out") {
      requireRole(c, ["crm_rep", "crm_hr"]);
      const initial = await owned("attendance", body.record_id, c);
      if (initial.user_id !== user)
        fail(403, "You can only check out your own attendance.");
      return transaction(async (tx) => {
        const row = await lock("attendance", initial.$id, c, tx);
        if (row.checked_out_at) fail(409, "Already checked out.");
        await deps.update(
          CRM_COLLECTIONS.attendance,
          row.$id,
          { checked_out_at: new Date().toISOString() },
          [],
          tx,
        );
        await audit(c, "check_out", row.$id, tx);
        return { id: row.$id };
      });
    }
    fail(400, "Unknown CRM action.");
  };
}
