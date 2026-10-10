import assert from "node:assert/strict";
import { test } from "node:test";
import { createHandler, restDependencies } from "./main.js";
import { crmSchema } from "./crm-schema.js";
import { provision } from "../../../scripts/provision-partner-service.mjs";

const token = "valid-session-token-at-least-20";
function setup(options = {}) {
  const rows = new Map(),
    versions = new Map(),
    transactions = new Map(),
    writes = [],
    queries = [];
  let serial = 0;
  const put = (col, id, data) =>
    rows.set(col + "/" + id, {
      $id: id,
      $createdAt: "2026-10-10T12:00:00Z",
      ...data,
    });
  put("partner_companies", "soul", {
    team_id: "soul-team",
    status: "verified",
  });
  put("partner_companies", "other", {
    team_id: "other-team",
    status: "verified",
  });
  put("crm_accounts", "account", {
    company_profile_id: "soul",
    name: "Pharmacy",
  });
  put("crm_accounts", "foreign-account", {
    company_profile_id: "other",
    name: "Private pharmacy",
  });
  put("crm_products", "product", {
    company_profile_id: "soul",
    name: "Example",
    currency: "EGP",
    unit_price_minor: 1050,
    stock_units: 10,
  });
  put("crm_products", "foreign-product", {
    company_profile_id: "other",
    name: "Private",
    currency: "USD",
    unit_price_minor: 200,
    stock_units: 10,
  });
  put("crm_invoices", "invoice", {
    company_profile_id: "soul",
    currency: "EGP",
    total_minor: 10000,
    paid_minor: 0,
  });
  put("crm_invoices", "foreign-invoice", {
    company_profile_id: "other",
    currency: "EGP",
    total_minor: 10000,
    paid_minor: 0,
  });
  put("crm_visits", "visit", {
    company_profile_id: "soul",
    assigned_user_id: "caller",
    status: "planned",
    account_id: "account",
  });
  put("crm_visits", "other-visit", {
    company_profile_id: "soul",
    assigned_user_id: "someone",
    status: "planned",
    account_id: "account",
  });
  const roles = options.roles || ["crm_manager"];
  const deps = {
    account: async (jwt) => {
      if (jwt !== token || options.revoked) throw Error("Rejected");
      return { $id: "caller" };
    },
    memberRoles: async (team, user) =>
      team === "soul-team" && user === "caller" && !options.pending
        ? roles
        : [],
    members: async () => ({ memberships: [] }),
    get: async (col, id, tx) => {
      const r =
        transactions.get(tx)?.staged.get(col + "/" + id) ||
        rows.get(col + "/" + id);
      if (!r) throw Object.assign(Error("Not found"), { status: 404 });
      return structuredClone(r);
    },
    list: async (col, qs) => {
      queries.push({ col, qs });
      let docs = [...rows.entries()]
        .filter(([k]) => k.startsWith(col + "/"))
        .map(([, r]) => r);
      for (const raw of qs) {
        const q = JSON.parse(raw);
        if (q.method === "equal")
          docs = docs.filter((r) => q.values.includes(r[q.attribute]));
      }
      docs.sort((a, b) => a.$id.localeCompare(b.$id));
      const cursor = qs.map(JSON.parse).find((q) => q.method === "cursorAfter");
      if (cursor)
        docs = docs.slice(
          docs.findIndex((r) => r.$id === cursor.values[0]) + 1,
        );
      const n = qs.map(JSON.parse).find((q) => q.method === "limit").values[0];
      return { documents: structuredClone(docs.slice(0, n)) };
    },
    begin: async () => {
      const $id = "tx" + ++serial;
      transactions.set($id, {
        staged: new Map(),
        baseline: new Map(),
        writes: [],
      });
      return { $id };
    },
    update: async (col, id, data, permissions, tx) => {
      const t = transactions.get(tx),
        key = col + "/" + id;
      const r = { ...(await deps.get(col, id, tx)), ...data };
      if (!t.baseline.has(key)) t.baseline.set(key, versions.get(key) || 0);
      t.staged.set(key, r);
      t.writes.push({ col, id, data, permissions });
      return r;
    },
    create: async (col, id, data, permissions, tx) => {
      if (options.failWrite)
        throw Object.assign(Error("Unavailable"), { status: 503 });
      const t = transactions.get(tx),
        key = col + "/" + id;
      if (rows.has(key) || t.staged.has(key))
        throw Object.assign(Error("Duplicate"), { status: 409 });
      t.baseline.set(key, versions.get(key) || 0);
      const r = { $id: id, ...data };
      t.staged.set(key, r);
      t.writes.push({ col, id, data, permissions });
      return r;
    },
    commit: async (tx) => {
      if (options.barrier) await options.barrier();
      if (options.failCommit)
        throw Object.assign(Error("Unavailable"), { status: 503 });
      const t = transactions.get(tx);
      for (const [key, v] of t.baseline)
        if ((versions.get(key) || 0) !== v)
          throw Object.assign(Error("Conflict"), { status: 409 });
      for (const [key, row] of t.staged) {
        rows.set(key, row);
        versions.set(key, (versions.get(key) || 0) + 1);
      }
      writes.push(...t.writes);
      transactions.delete(tx);
    },
    rollback: async (tx) => {
      transactions.delete(tx);
    },
  };
  const handler = createHandler(deps, "reviewers", options.enabled !== false);
  const run = (body = {}) =>
    handler({
      req: {
        method: "POST",
        headers: {},
        bodyJson: {
          jwt: token,
          company_profile_id: "soul",
          request_id: "request-1",
          ...body,
        },
      },
      res: { json: (body, status) => ({ body, status }) },
    });
  return { run, rows, writes, queries, transactions, put, deps };
}
const payment = {
  action: "crm_record_payment",
  invoice_id: "invoice",
  amount_minor: 6000,
  reference: "Bank transfer",
};
const stock = {
  action: "crm_move_stock",
  product_id: "product",
  quantity_delta: -6,
  reason: "Dispatch",
};
function barrier() {
  let count = 0,
    resolve;
  const ready = new Promise((r) => (resolve = r));
  return async () => {
    if (++count === 2) resolve();
    await ready;
  };
}

test("CRM denies anonymous and revoked callers before reading business data", async () => {
  for (const options of [{}, { revoked: true }]) {
    const s = setup(options),
      r = await s.run({
        action: "crm_list",
        resource: "accounts",
        ...(options.revoked ? {} : { jwt: "" }),
      });
    assert.equal(r.status, 401);
    assert.equal(s.queries.length, 0);
    assert.equal(s.writes.length, 0);
  }
});
test("CRM stays unavailable until server gate is enabled", async () => {
  const s = setup({ enabled: false });
  assert.equal((await s.run({ action: "crm_capabilities" })).status, 503);
  assert.equal(s.writes.length, 0);
});
test("caller cannot select another company or claim a role", async () => {
  const s = setup({ roles: ["crm_rep"] });
  assert.equal(
    (
      await s.run({
        ...payment,
        company_profile_id: "other",
        role: "crm_manager",
      })
    ).status,
    403,
  );
  assert.equal((await s.run({ ...payment, role: "crm_finance" })).status, 403);
  assert.equal(s.writes.length, 0);
});
test("pending membership and unrelated team roles grant no CRM access", async () => {
  const a = setup({ pending: true });
  assert.equal(
    (await a.run({ action: "crm_list", resource: "accounts" })).status,
    403,
  );
  const b = setup({ roles: ["owner"] });
  assert.equal(
    (await b.run({ action: "crm_list", resource: "invoices" })).status,
    403,
  );
});
test("generic table or SQL cannot broaden a company read", async () => {
  const s = setup();
  const r = await s.run({
    action: "crm_list",
    resource: "accounts",
    table: "admins",
    where: "1=1",
    select: "*",
    auth: false,
  });
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.body.records.map((x) => x.id),
    ["account"],
  );
  assert.ok(!("created_by" in r.body.records[0]));
  assert.equal(
    (await s.run({ action: "crm_list", resource: "admins" })).status,
    400,
  );
});
test("representatives only see assigned visits and own attendance", async () => {
  const s = setup({ roles: ["crm_rep"] });
  s.put("crm_attendance", "own", {
    company_profile_id: "soul",
    user_id: "caller",
  });
  s.put("crm_attendance", "other", {
    company_profile_id: "soul",
    user_id: "someone",
  });
  const r = await s.run({ action: "crm_list", resource: "visits" });
  assert.deepEqual(
    r.body.records.map((x) => x.id),
    ["visit"],
  );
  const a = await s.run({ action: "crm_list", resource: "attendance" });
  assert.deepEqual(
    a.body.records.map((x) => x.id),
    ["own"],
  );
  assert.equal(
    (
      await s.run({
        action: "crm_list",
        resource: "visits",
        after: "other-visit",
      })
    ).status,
    403,
  );
});
test("foreign related records cannot be used for invoice, visit, payment or stock", async () => {
  for (const body of [
    { ...payment, invoice_id: "foreign-invoice" },
    { ...stock, product_id: "foreign-product" },
    {
      action: "crm_plan_visit",
      account_id: "foreign-account",
      scheduled_date: "2026-10-12",
    },
    {
      action: "crm_create_invoice",
      account_id: "account",
      lines: [{ product_id: "foreign-product", quantity: 1 }],
      tax_minor: 0,
      due_date: "2026-10-12",
    },
  ]) {
    const s = setup();
    assert.equal((await s.run(body)).status, 403);
    assert.equal(s.writes.length, 0);
  }
});
test("accounts use server-derived ownership and private ACLs with atomic audit", async () => {
  const s = setup();
  const r = await s.run({
    action: "crm_create_account",
    name: "New pharmacy",
    account_type: "pharmacy",
    created_by: "spoof",
    organization_id: "other",
    permissions: ['read("any")'],
  });
  assert.equal(r.status, 201);
  const row = s.rows.get("crm_accounts/request-1");
  assert.equal(row.company_profile_id, "soul");
  assert.equal(row.created_by, "caller");
  assert.ok(s.writes.every((x) => JSON.stringify(x.permissions) === "[]"));
  assert.ok(s.writes.some((x) => x.col === "crm_audit_events"));
});
test("invoice amounts and currency come from company products", async () => {
  const s = setup();
  const r = await s.run({
    action: "crm_create_invoice",
    account_id: "account",
    lines: [{ product_id: "product", quantity: 3, unit_price_minor: 1 }],
    tax_minor: 150,
    due_date: "2026-10-12",
    total_minor: 1,
  });
  assert.equal(r.status, 201);
  const row = s.rows.get("crm_invoices/request-1");
  assert.equal(row.total_minor, 3300);
  assert.equal(row.paid_minor, 0);
  assert.equal(row.currency, "EGP");
  assert.equal(s.rows.get("crm_products/product").stock_units, 10);
});
test("mixed currencies, fractional quantities, invalid dates and overflow are rejected", async () => {
  for (const mutation of [
    {
      lines: [
        { product_id: "product", quantity: 1 },
        { product_id: "usd", quantity: 1 },
      ],
    },
    { lines: [{ product_id: "product", quantity: 1.5 }] },
    { due_date: "2026-02-30" },
    { tax_minor: 1000000000 },
  ]) {
    const s = setup();
    s.put("crm_products", "usd", {
      company_profile_id: "soul",
      name: "USD",
      currency: "USD",
      unit_price_minor: 1,
    });
    assert.equal(
      (
        await s.run({
          action: "crm_create_invoice",
          account_id: "account",
          lines: [{ product_id: "product", quantity: 1 }],
          tax_minor: 0,
          due_date: "2026-10-12",
          ...mutation,
        })
      ).status,
      400,
    );
    assert.equal(s.writes.length, 0);
  }
});
test("replayed payment does not increment paid amount twice", async () => {
  const s = setup();
  assert.equal((await s.run(payment)).status, 201);
  assert.equal((await s.run(payment)).status, 409);
  assert.equal(s.rows.get("crm_invoices/invoice").paid_minor, 6000);
  assert.equal(
    [...s.rows.keys()].filter((x) => x.startsWith("crm_payments/")).length,
    1,
  );
  assert.equal(s.transactions.size, 0);
});
test("payments cannot exceed outstanding amount", async () => {
  const s = setup();
  assert.equal((await s.run({ ...payment, amount_minor: 10001 })).status, 409);
  assert.equal(s.rows.get("crm_invoices/invoice").paid_minor, 0);
  assert.equal(s.writes.length, 0);
});
test("concurrent payments cannot partially commit or overpay", async () => {
  const s = setup({ barrier: barrier() });
  const result = await Promise.all(
    ["one", "two"].map((request_id) => s.run({ ...payment, request_id })),
  );
  assert.deepEqual(result.map((x) => x.status).sort(), [201, 409]);
  assert.equal(s.rows.get("crm_invoices/invoice").paid_minor, 6000);
  assert.equal(
    [...s.rows.keys()].filter((x) => x.startsWith("crm_payments/")).length,
    1,
  );
});
test("concurrent stock dispatches cannot make stock negative", async () => {
  const s = setup({ barrier: barrier() });
  const result = await Promise.all(
    ["one", "two"].map((request_id) => s.run({ ...stock, request_id })),
  );
  assert.deepEqual(result.map((x) => x.status).sort(), [201, 409]);
  assert.equal(s.rows.get("crm_products/product").stock_units, 4);
});
test("stock rejects empty, fractional and insufficient quantities", async () => {
  for (const quantity_delta of [0, -11, 1.5]) {
    const s = setup();
    const r = await s.run({ ...stock, quantity_delta });
    assert.ok([400, 409].includes(r.status));
    assert.equal(s.writes.length, 0);
  }
});
test("failed commit rolls back financial record and returns no receipt", async () => {
  const s = setup({ failCommit: true });
  const r = await s.run(payment);
  assert.equal(r.status, 503);
  assert.equal(r.body.id, undefined);
  assert.equal(s.rows.get("crm_invoices/invoice").paid_minor, 0);
  assert.equal(s.writes.length, 0);
  assert.equal(s.transactions.size, 0);
});
test("failed persistence returns no receipt", async () => {
  const s = setup({ failWrite: true });
  const r = await s.run(stock);
  assert.equal(r.status, 503);
  assert.equal(r.body.success, false);
  assert.equal(s.rows.get("crm_products/product").stock_units, 10);
  assert.equal(s.transactions.size, 0);
});
test("only assignee or manager can complete a visit; completion is terminal", async () => {
  const s = setup({ roles: ["crm_rep"] });
  assert.equal(
    (await s.run({ action: "crm_complete_visit", record_id: "other-visit" }))
      .status,
    403,
  );
  assert.equal(
    (await s.run({ action: "crm_complete_visit", record_id: "visit" })).status,
    201,
  );
  assert.equal(
    (await s.run({ action: "crm_complete_visit", record_id: "visit" })).status,
    409,
  );
});
test("representative cannot assign a visit to another user", async () => {
  const s = setup({ roles: ["crm_rep"] });
  assert.equal(
    (
      await s.run({
        action: "crm_plan_visit",
        account_id: "account",
        assigned_user_id: "someone",
        scheduled_date: "2026-10-12",
      })
    ).status,
    403,
  );
});
test("attendance is self-owned and duplicate daily check-in is rejected", async () => {
  const s = setup({ roles: ["crm_rep"] });
  const r = await s.run({ action: "crm_check_in", user_id: "someone" });
  assert.equal(r.status, 201);
  assert.equal(s.rows.get("crm_attendance/" + r.body.id).user_id, "caller");
  assert.equal(
    (await s.run({ action: "crm_check_in", request_id: "new" })).status,
    409,
  );
  assert.equal(
    (await s.run({ action: "crm_check_out", record_id: r.body.id })).status,
    201,
  );
  assert.equal(
    (await s.run({ action: "crm_check_out", record_id: r.body.id })).status,
    409,
  );
});
test("HR role cannot clock another employee out", async () => {
  const s = setup({ roles: ["crm_hr"] });
  s.put("crm_attendance", "another", {
    company_profile_id: "soul",
    user_id: "someone",
    checked_in_at: "2026-10-10T12:00:00Z",
  });
  assert.equal(
    (await s.run({ action: "crm_check_out", record_id: "another" })).status,
    403,
  );
});
test("pagination is bounded and rejects cross-company cursors", async () => {
  const s = setup();
  for (let i = 0; i < 30; i++)
    s.put("crm_accounts", "row" + String(i).padStart(2, "0"), {
      company_profile_id: "soul",
      name: "Account",
    });
  const r = await s.run({ action: "crm_list", resource: "accounts" });
  assert.equal(r.body.records.length, 25);
  assert.ok(r.body.next_cursor);
  const next = await s.run({
    action: "crm_list",
    resource: "accounts",
    after: r.body.next_cursor,
  });
  assert.equal(next.body.records.length, 6);
  assert.equal(
    (
      await s.run({
        action: "crm_list",
        resource: "accounts",
        after: "foreign-account",
      })
    ).status,
    403,
  );
});
test("schema contains private audit, integer amounts, and rejects broad collection ACLs", async () => {
  assert.equal(crmSchema.length, 8);
  assert.ok(crmSchema.every((c) => c.id.length <= 36));
  assert.ok(
    crmSchema
      .find((c) => c.id === "crm_invoices")
      .fields.some((f) => f[0] === "total_minor" && f[1] === "integer"),
  );
  await assert.rejects(
    provision(
      async () => ({ documentSecurity: true, $permissions: ['read("users")'] }),
      crmSchema,
    ),
    /Unsafe collection/,
  );
});
test("REST role adapter ignores unconfirmed memberships", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        memberships: [
          { userId: "caller", confirm: false, roles: ["crm_manager"] },
        ],
      }),
    });
    const deps = restDependencies(
      {
        APPWRITE_ENDPOINT: "https://example.test/v1",
        APPWRITE_PROJECT_ID: "p",
        APPWRITE_API_KEY: "test",
      },
      {},
    );
    assert.deepEqual(await deps.memberRoles("team", "caller"), []);
  } finally {
    globalThis.fetch = original;
  }
});

test("oversized invoice snapshots fail before persistence", async () => {
  const s = setup();
  s.rows.get("crm_products/product").name =
    "\u0001".repeat(60) + "a".repeat(196);
  const result = await s.run({
    action: "crm_create_invoice",
    account_id: "account",
    lines: Array.from({ length: 20 }, () => ({
      product_id: "product",
      quantity: 1,
    })),
    tax_minor: 0,
    due_date: "2026-10-20",
  });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /Use fewer lines/);
  assert.equal(s.writes.length, 0);
});

test("business conflicts retain actionable payment and stock messages", async () => {
  const s = setup();
  const paymentResult = await s.run({ ...payment, amount_minor: 10001 });
  assert.equal(paymentResult.status, 409);
  assert.match(paymentResult.body.error, /outstanding balance/);
  const stockResult = await s.run({ ...stock, quantity_delta: -11 });
  assert.equal(stockResult.status, 409);
  assert.match(stockResult.body.error, /Insufficient stock/);
  assert.equal(s.writes.length, 0);
  assert.equal(s.rows.get("crm_invoices/invoice").paid_minor, 0);
  assert.equal(s.rows.get("crm_products/product").stock_units, 10);
});
