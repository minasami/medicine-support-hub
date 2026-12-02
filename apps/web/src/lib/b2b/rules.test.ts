import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCsv,
  commissionDue,
  csvCell,
  isValidPhone,
  orderCsvRows,
  parseAgreedValueInput,
  parseQuantity,
  ORDER_CSV_HEADERS,
} from "./rules.ts";

test("commission is 2% of the agreed value and only when a value is set", () => {
  assert.equal(commissionDue(null), null);
  assert.equal(commissionDue(undefined), null);
  assert.equal(commissionDue(0), 0);
  assert.equal(commissionDue(1000), 20);
  assert.equal(commissionDue(12500.5), 250.01);
  assert.equal(commissionDue(-1), null);
});

test("quantity, agreed value and phone parsing", () => {
  assert.equal(parseQuantity("20"), 20);
  for (const bad of ["0", "-1", "1.5", "1e3", "abc", "", "99999999"])
    assert.equal(parseQuantity(bad), null, bad);
  assert.equal(parseAgreedValueInput(""), null);
  assert.equal(parseAgreedValueInput("100.25"), 100.25);
  assert.equal(parseAgreedValueInput("-1"), undefined);
  assert.equal(parseAgreedValueInput("=1+1"), undefined);
  assert.equal(isValidPhone("+20 100 000 0000"), true);
  assert.equal(isValidPhone("phone"), false);
});

test("CSV escapes quotes, commas, newlines and blocks formula injection", () => {
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
  for (const evil of [
    '=HYPERLINK("http://x")',
    "+1+1",
    "-2+3",
    "@SUM(A1)",
    "\tcmd",
    "\rcmd",
  ]) {
    assert.ok(csvCell(evil).replace(/^"/, "").startsWith("'"), evil);
  }
  assert.ok(csvCell("  =1+1").startsWith("'"));
  assert.ok(csvCell("\n=1").replace(/^"/, "").startsWith("'"));
  assert.equal(csvCell(-5), "-5");
  assert.equal(csvCell(Number.NaN), "");
  assert.equal(csvCell(null), "");
  const csv = buildCsv(
    ORDER_CSV_HEADERS,
    orderCsvRows([
      {
        $id: "o1",
        $createdAt: "2026-12-02T10:00:00.000Z",
        buyer_type: "pharmacy",
        buyer_name: "=cmd|' /C calc'!A0",
        buyer_licence: "L",
        buyer_phone: "+201000000000",
        buyer_city: "Cairo",
        buyer_verified: false,
        company_slug: "acme",
        company_name: "Acme, Inc",
        product_name: "X",
        quantity: 3,
        status: "agreed",
        agreed_value_egp: 1000,
        admin_note: "",
      },
    ]),
  );
  const [header, row] = csv.split("\r\n");
  assert.equal(header.split(",").length, ORDER_CSV_HEADERS.length);
  assert.ok(row.includes("'=cmd"));
  assert.ok(
    row.includes("'+201000000000"),
    "phone starting with + is neutralised",
  );
  assert.ok(row.includes('"Acme, Inc"'));
  assert.ok(row.endsWith(",1000,20,"));
  // Stored ledger figure wins over recomputation.
  const stored = orderCsvRows([
    {
      $id: "o2",
      $createdAt: "",
      buyer_type: "pharmacy",
      buyer_name: "B",
      buyer_licence: "L",
      buyer_phone: "1",
      buyer_city: "C",
      buyer_verified: true,
      company_slug: "a",
      company_name: "A",
      product_name: "P",
      quantity: 1,
      status: "agreed",
      agreed_value_egp: 1000,
      commission_due_egp: 15,
    },
  ]);
  assert.equal(stored[0][14], 15);
});
