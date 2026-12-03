import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  B2B_ACCOUNT_DELETION_PATH,
  B2B_DATA_CONSENT_LABEL,
  B2B_DATA_CONSENT_REQUIRED,
  B2B_DATA_USE_COLLECT,
  B2B_DATA_USE_CONTACT,
  B2B_DATA_USE_PURPOSE,
  B2B_DATA_USE_RECIPIENTS,
  B2B_DATA_USE_RETENTION,
  B2B_DATA_USE_RIGHTS,
  B2B_DATA_USE_TITLE,
  B2B_PRIVACY_CONTACT_EMAIL,
  B2B_PRIVACY_PATH,
  B2B_CONSENT_VERSION,
  B2B_RETENTION_NEEDS_LEGAL_REVIEW,
  B2B_RETENTION_PERIOD,
  CSV_UTF8_BOM,
  ORDER_CSV_BASE_HEADERS,
  ORDER_CSV_HEADERS,
  ORDER_CSV_PII_HEADERS,
  buildCsv,
  buildCsvFile,
  commissionDue,
  csvCell,
  isValidPhone,
  needsCsvInjectionGuard,
  orderCsvFile,
  orderCsvHeaders,
  orderCsvRows,
  parseAgreedValueInput,
  parseQuantity,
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

const formulaPayloads = [
  '=HYPERLINK("http://x")',
  "+1+1",
  "-2+3",
  "@SUM(A1)",
  "\tcmd",
  "\rcmd",
  "\n=1",
  "  =1+1",
  "\t=cmd",
  '"=1+1"',
  '  "=cmd"',
  "'=1+1",
  "\uFEFF=1+1",
  "\uFF1D1+1",
  ' "=SUM(A1)"',
];

test("CSV escapes quotes, commas, newlines and blocks formula injection", () => {
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(csvCell("line1\r\nline2"), '"line1\r\nline2"');
  assert.equal(csvCell("Cairo, EG"), '"Cairo, EG"');
  assert.equal(csvCell('say "hello"'), '"say ""hello"""');
  assert.equal(csvCell(true), "true");
  assert.equal(csvCell(-5), "-5");
  assert.equal(csvCell(Number.NaN), "");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
  assert.equal(needsCsvInjectionGuard("Cairo"), false);
  assert.equal(needsCsvInjectionGuard('"Cairo Pharmacy"'), false);
  for (const evil of formulaPayloads) {
    assert.equal(needsCsvInjectionGuard(evil), true, evil);
    const cell = csvCell(evil);
    assert.ok(cell.replace(/^"/, "").startsWith("'"), `${evil} -> ${cell}`);
  }
  const quoted = csvCell("\"=cmd|' /C calc'!A0\"");
  assert.ok(quoted.startsWith("\"'"));
  assert.ok(quoted.includes('""'));
  const padded = "\uFEFF".repeat(2000) + "Cairo";
  assert.equal(needsCsvInjectionGuard(padded), false);
  assert.equal(csvCell(padded), padded);
  const quotedPad = "\uFEFF".repeat(200) + '"'.repeat(50) + "Cairo";
  assert.equal(needsCsvInjectionGuard(quotedPad), false);
});

function sampleOrder(extra: Record<string, unknown> = {}) {
  return {
    $id: "o1",
    $createdAt: "2026-12-02T10:00:00.000Z",
    buyer_type: "pharmacy",
    buyer_name: "=cmd|' /C calc'!A0",
    buyer_licence: "LIC-SECRET-99",
    buyer_phone: "+201000000000",
    buyer_city: "Cairo",
    buyer_verified: false,
    company_slug: "acme",
    company_name: "Acme, Inc",
    product_name: "باراسيتامول",
    quantity: 3,
    status: "agreed",
    agreed_value_egp: 1000,
    admin_note: "=cmd|note",
    ...extra,
  };
}

test("default CSV keeps buyer name but omits licence, phone, city and admin notes, with a UTF-8 BOM", () => {
  assert.deepEqual(ORDER_CSV_HEADERS, ORDER_CSV_BASE_HEADERS);
  assert.ok(!ORDER_CSV_BASE_HEADERS.includes("buyer_licence"));
  assert.ok(!ORDER_CSV_BASE_HEADERS.includes("buyer_phone"));
  assert.ok(!ORDER_CSV_BASE_HEADERS.includes("buyer_city"));
  assert.ok(
    ORDER_CSV_BASE_HEADERS.includes("buyer"),
    "name stays for commission matching",
  );
  assert.ok(!ORDER_CSV_BASE_HEADERS.includes("admin_note"));
  assert.deepEqual(orderCsvHeaders(), [...ORDER_CSV_BASE_HEADERS]);
  assert.deepEqual(orderCsvHeaders({ includePii: true }), [
    ...ORDER_CSV_BASE_HEADERS,
    ...ORDER_CSV_PII_HEADERS,
  ]);

  const file = orderCsvFile([sampleOrder()]);
  assert.ok(file.startsWith(CSV_UTF8_BOM));
  assert.equal(buildCsvFile(["h"], [["قيم"]]).startsWith(CSV_UTF8_BOM), true);
  const csv = file.slice(CSV_UTF8_BOM.length);
  const [header, row] = csv.split("\r\n");
  assert.equal(header, ORDER_CSV_BASE_HEADERS.join(","));
  assert.equal(header.split(",").length, ORDER_CSV_BASE_HEADERS.length);
  assert.ok(row.includes("'=cmd"));
  assert.ok(row.includes('"Acme, Inc"'));
  assert.ok(row.includes("باراسيتامول"));
  assert.ok(!row.includes("LIC-SECRET-99"));
  assert.ok(!row.includes("+201000000000"));
  assert.ok(!row.includes("'+201000000000"));
  assert.ok(!row.includes("Cairo"), "city is opt-in only");
  assert.ok(!csv.includes("admin_note"));
  assert.ok(!row.includes("'=cmd|note"));
  assert.ok(row.endsWith(",agreed,1000,20"));

  const stored = orderCsvRows([
    sampleOrder({
      $id: "o2",
      buyer_name: "B",
      buyer_licence: "L",
      buyer_phone: "1",
      buyer_city: "C",
      buyer_verified: true,
      company_slug: "a",
      company_name: "A",
      product_name: "P",
      quantity: 1,
      commission_due_egp: 15,
    }),
  ]);
  assert.equal(stored[0][11], 15);
});

test("rows of a deleted account export as anonymized (name column keeps the marker, no identity columns by default)", () => {
  const row = orderCsvRows([
    sampleOrder({
      buyer_name: "[deleted buyer]",
      buyer_licence: "[deleted]",
      buyer_phone: "[deleted]",
      buyer_city: "[deleted]",
    }),
  ])[0];
  assert.equal(row[3], "[deleted buyer]");
  assert.equal(needsCsvInjectionGuard("[deleted buyer]"), false);
  assert.ok(!row.includes("LIC-SECRET-99"));
});

test("opt-in PII CSV adds licence, phone, city and notes, still injection-safe", () => {
  const file = orderCsvFile([sampleOrder()], { includePii: true });
  assert.ok(file.startsWith(CSV_UTF8_BOM));
  const csv = file.slice(CSV_UTF8_BOM.length);
  const [header, row] = csv.split("\r\n");
  assert.ok(header.endsWith("buyer_licence,buyer_phone,buyer_city,admin_note"));
  assert.ok(row.includes("Cairo"));
  assert.ok(row.includes("LIC-SECRET-99"));
  assert.ok(
    row.includes("'+201000000000"),
    "phone starting with + is neutralised",
  );
  assert.ok(row.includes("'=cmd|note"));
  const cells = row.split(",");
  // last cell is the quoted/prefixed admin note
  assert.ok(cells.at(-1)?.replace(/^"/, "").startsWith("'"));
});

test("consent copy (EN+AR) discloses collection, purpose, recipients, consent, rights, contact and the owner-chosen retention period", () => {
  const en = [
    B2B_DATA_USE_TITLE[0],
    B2B_DATA_USE_COLLECT[0],
    B2B_DATA_USE_PURPOSE[0],
    B2B_DATA_USE_RECIPIENTS[0],
    B2B_DATA_USE_RIGHTS[0],
    B2B_DATA_USE_RETENTION[0],
    B2B_DATA_USE_CONTACT[0],
    B2B_DATA_CONSENT_LABEL[0],
    B2B_DATA_CONSENT_REQUIRED[0],
  ].join("\n");
  const ar = [
    B2B_DATA_USE_TITLE[1],
    B2B_DATA_USE_COLLECT[1],
    B2B_DATA_USE_PURPOSE[1],
    B2B_DATA_USE_RECIPIENTS[1],
    B2B_DATA_USE_RIGHTS[1],
    B2B_DATA_USE_RETENTION[1],
    B2B_DATA_USE_CONTACT[1],
    B2B_DATA_CONSENT_LABEL[1],
    B2B_DATA_CONSENT_REQUIRED[1],
  ].join("\n");

  for (const [label, text] of [
    ["en", en],
    ["ar", ar],
  ] as const) {
    const lower = text.toLowerCase();
    assert.match(text, /licence|ترخيص/, label);
    assert.match(text, /phone|الهاتف/, label);
    assert.match(text, /city|المدينة/, label);
    assert.match(text, /product|المنتج/, label);
    assert.match(lower, /consent|موافق/, label);
    assert.match(text, /administrators|مشرف/, label);
    assert.match(text, /company|الشركة/, label);
    assert.match(text, /151|١٥١/);
    assert.match(text, /2020|٢٠٢٠/);
    assert.match(text, /delete|حذف/, label);
    assert.match(text, /does not sell|لا تبيع/, label);
    assert.ok(
      text.includes(B2B_RETENTION_PERIOD[label === "en" ? 0 : 1]),
      `${label} retention text must contain the owner-chosen period verbatim`,
    );
    // The only periods in the copy are the 12-month rule and the 5-year ledger.
    // The ledger keeps 5 years with the identity removed (owner decision 2026-12-03, accounting period to confirm).
    const withoutPeriod = text
      .replace(B2B_RETENTION_PERIOD[label === "en" ? 0 : 1], "")
      .replace(/5 years/g, "")
      .replace(/٥ سنوات/g, "");
    assert.equal(
      /\b\d+\s*(days?|months?|years?)\b|\d+\s*(يوم|أيام|شهر|شهراً|سنة|سنوات)/i.test(
        withoutPeriod,
      ),
      false,
      `${label} must not state any other retention period`,
    );
    assert.match(
      text,
      /identity removed|إزالة هويتك/,
      `${label} explains identity-removed accounting records`,
    );
    assert.doesNotMatch(
      text,
      /legally reviewed|reviewed by (a )?lawyer|تمت المراجعة القانونية/i,
      label,
    );
  }
  assert.match(
    B2B_RETENTION_PERIOD[0],
    /^12 months after your last request, or 12 months after you registered if you never sent a request$/,
  );
  assert.equal(
    B2B_RETENTION_NEEDS_LEGAL_REVIEW,
    true,
    "stays true until a lawyer has reviewed the period",
  );
  // Changing the consent text must bump B2B_CONSENT_VERSION (server stores it next to consented_at).
  const consentText = JSON.stringify([
    B2B_DATA_USE_TITLE,
    B2B_DATA_USE_COLLECT,
    B2B_DATA_USE_PURPOSE,
    B2B_DATA_USE_RECIPIENTS,
    B2B_DATA_USE_RIGHTS,
    B2B_DATA_USE_RETENTION,
    B2B_DATA_USE_CONTACT,
    B2B_DATA_CONSENT_LABEL,
  ]);
  const hash = createHash("sha256").update(consentText).digest("hex");
  assert.deepEqual(
    [B2B_CONSENT_VERSION, hash],
    [
      "b2b-consent-2026-12-03",
      "02af2ed3d36f2fb882cc760d5f7fd7755e864207ec259e10aa63bc86662b74b4",
    ],
    "consent text changed: bump B2B_CONSENT_VERSION (here and in functions/b2b-service/src/access.js CONSENT_VERSION) and update this pin",
  );
  assert.equal(B2B_PRIVACY_CONTACT_EMAIL, "minasamitawfiksaad@gmail.com");
  assert.equal(B2B_PRIVACY_PATH, "/privacy");
  assert.equal(B2B_ACCOUNT_DELETION_PATH, "/account-deletion");
  // buildCsv still used by older call sites: BOM is only on buildCsvFile.
  assert.equal(buildCsv(["a"], [["b"]]).startsWith(CSV_UTF8_BOM), false);
});
