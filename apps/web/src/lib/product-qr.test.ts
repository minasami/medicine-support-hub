import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import QRCode from "qrcode";
import { drugDeepLink } from "./public-site.ts";
import {
  PRODUCT_QR_DISCLAIMER,
  canonicalIdFromPortfolioRow,
  crc32,
  productQrFileStem,
  productQrPayload,
  readStoredZip,
  zipStored,
} from "./product-qr.ts";
import { isSafeQrSvg, renderProductQr } from "./product-qr-image.ts";

const card = readFileSync(new URL("../components/product-qr-card.tsx", import.meta.url), "utf8");
const panel = readFileSync(new URL("../components/company-product-qr-panel.tsx", import.meta.url), "utf8");
const detail = readFileSync(new URL("../pages/medicine-detail-page.tsx", import.meta.url), "utf8");
const workspace = readFileSync(new URL("../pages/company-workspace.tsx", import.meta.url), "utf8");
const scan = readFileSync(new URL("../pages/barcode-scan.tsx", import.meta.url), "utf8");

test("product QR payload is the canonical drug deep link", () => {
  assert.equal(productQrPayload("42"), drugDeepLink("42"));
  assert.equal(productQrPayload("42"), "https://medicinesupport.app/drug/42/");
  assert.equal(productQrPayload(" 42 "), drugDeepLink("42"));
  assert.equal(productQrPayload("a/b c"), "https://medicinesupport.app/drug/a%2Fb%20c/");
  assert.equal(productQrPayload("n~Concor 5"), drugDeepLink("n~Concor 5"));
  assert.throws(() => productQrPayload("  "), /Missing product id/);
});

test("rendered QR symbol matches the canonical product deep link", async () => {
  for (const id of ["42", "a/b c", "n~Concor 5"]) {
    const rendered = await renderProductQr(id);
    assert.equal(rendered.payload, drugDeepLink(id));
    assert.equal(rendered.payload, productQrPayload(id));
    assert.equal(isSafeQrSvg(rendered.svg), true);
    assert.match(rendered.svg, /<svg[\s>]/);
    const symbol = QRCode.create(rendered.payload);
    const canonical = QRCode.create(drugDeepLink(id));
    assert.deepEqual([...symbol.modules.data], [...canonical.modules.data]);
    assert.ok(rendered.pngDataUrl);
    assert.match(rendered.pngDataUrl!, /^data:image\/png;base64,/);
    const png = Buffer.from(rendered.pngDataUrl!.split(",")[1], "base64");
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  }
  const a = await renderProductQr("1");
  const b = await renderProductQr("2");
  assert.notEqual(a.svg, b.svg);
  assert.notEqual(a.payload, b.payload);
});

test("portfolio rows use a live canonical id, otherwise the monograph path", () => {
  assert.equal(canonicalIdFromPortfolioRow({ canonical_id: 1002, product_url: "/catalog/n~Other" }), "1002");
  assert.equal(
    canonicalIdFromPortfolioRow({ canonical_id: 90001, product_url: "/catalog/n~Concor%205" }),
    "n~Concor 5",
  );
  assert.equal(
    canonicalIdFromPortfolioRow({
      id: "6b1c0c3e-1c1a-4a1a-9c1a-1c1a1c1a1c1a",
      product_url: "https://medicinesupport.app/drug/77",
    }),
    "77",
  );
  assert.equal(canonicalIdFromPortfolioRow({ id: "med_15" }), "med_15");
  assert.equal(canonicalIdFromPortfolioRow({ canonical_id: 0, id: "not-a-product" }), null);
});

test("download names stay a single path segment", () => {
  const stem = productQrFileStem("a/b c", "Concor 5 mg");
  assert.equal(stem.includes("/"), false);
  assert.equal(stem.includes(" "), false);
  assert.match(stem, /^meds-hub-/);
  assert.equal(productQrFileStem("42"), "meds-hub-42");
});

test("crc32 and stored zip round-trip PNG bytes", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const svg = new TextEncoder().encode("<svg></svg>");
  const zip = zipStored([
    { name: "meds-hub-42.png", data: png },
    { name: "meds-hub-a.svg", data: svg },
  ]);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  const entries = readStoredZip(zip);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, "meds-hub-42.png");
  assert.deepEqual([...entries[0].data], [...png]);
  assert.equal(entries[1].name, "meds-hub-a.svg");
  assert.equal(new TextDecoder().decode(entries[1].data), "<svg></svg>");
  assert.equal(readStoredZip(zipStored([])).length, 0);
  assert.throws(() => zipStored([{ name: "../x.png", data: png }]), /single path segment/);
});

test("disclaimer says the code opens the Meds Hub page and is not an official EDA e-label", () => {
  assert.match(PRODUCT_QR_DISCLAIMER.en, /opens the Meds Hub product page/i);
  assert.match(PRODUCT_QR_DISCLAIMER.en, /not an official EDA e-label/i);
  assert.match(PRODUCT_QR_DISCLAIMER.en, /does not replace the electronic leaflet/i);
  assert.match(PRODUCT_QR_DISCLAIMER.en, /does not prove authenticity/i);
  assert.doesNotMatch(PRODUCT_QR_DISCLAIMER.en, /anti-counterfeit|authenticates|compliance with EDA/i);
  assert.match(PRODUCT_QR_DISCLAIMER.ar, /[\u0600-\u06FF]/);
  assert.match(PRODUCT_QR_DISCLAIMER.ar, /Meds Hub/);
  assert.match(PRODUCT_QR_DISCLAIMER.ar, /هيئة الدواء/);
  for (const src of [card, panel, detail, workspace, scan]) {
    assert.doesNotMatch(src, /anti-counterfeit|proves authenticity|official e-label QR/i);
  }
  assert.match(card, /PRODUCT_QR_DISCLAIMER/);
  assert.match(panel, /PRODUCT_QR_DISCLAIMER/);
  assert.match(scan, /PRODUCT_QR_DISCLAIMER/);
  assert.match(scan, /text-start[\s\S]{0,160}PRODUCT_QR_DISCLAIMER/);
  assert.match(detail, /ProductQrCard/);
  // The workspace no longer mounts the QR panel: its product list came from the retired Appwrite service, so the
  // medicines tab says the list is moving to the new API instead of rendering QR codes for data it cannot load.
  assert.doesNotMatch(workspace, /CompanyProductQrPanel/);
});
