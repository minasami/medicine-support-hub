import assert from "node:assert/strict";
import test from "node:test";
import { parseScanPayload } from "./scan-payload.ts";
import { drugDeepLink } from "./public-site.ts";

test("https /drug/:id URLs are the same catalog id as /medicines/:id", () => {
  const fromDrug = parseScanPayload("https://medicinesupport.app/drug/42/");
  const fromMedicines = parseScanPayload("https://medicinesupport.app/medicines/42");
  const fromMedicine = parseScanPayload("https://www.medicinesupport.app/medicine/42/");
  const fromCatalog = parseScanPayload("http://localhost:5173/catalog/42?utm=qr");
  for (const parsed of [fromDrug, fromMedicines, fromMedicine, fromCatalog]) {
    assert.equal(parsed.kind, "url");
    assert.equal(parsed.catalogId, "42");
  }
});

test("product QR payload round-trips through the scanner, including encoding", () => {
  for (const id of ["42", "n~Concor 5", "a/b c", "med_1002", "دواء-١"]) {
    const payload = drugDeepLink(id);
    assert.equal(payload, `https://medicinesupport.app/drug/${encodeURIComponent(id)}/`);
    const parsed = parseScanPayload(payload);
    assert.equal(parsed.kind, "url");
    assert.equal(parsed.catalogId, id);
    assert.equal(parseScanPayload(`/drug/${encodeURIComponent(id)}`).catalogId, id);
    assert.equal(parseScanPayload(`medicinesupport.app/medicines/${encodeURIComponent(id)}`).catalogId, id);
  }
});

test("case-insensitive drug path and query string still yield the id", () => {
  const parsed = parseScanPayload("HTTPS://medicinesupport.app/DRUG/9?x=1#section");
  assert.equal(parsed.catalogId, "9");
});

test("a non-product URL is not treated as a catalog id", () => {
  const parsed = parseScanPayload("https://example.com/not-a-product");
  assert.equal(parsed.kind, "url");
  assert.equal(parsed.catalogId, undefined);
  assert.equal(parsed.name, "https://example.com/not-a-product");
});

test("retail barcodes and GS1 element strings stay barcodes", () => {
  const ean = parseScanPayload("6221234567890");
  assert.equal(ean.kind, "barcode");
  assert.equal(ean.barcode, "6221234567890");

  const spaced = parseScanPayload("622 1234 567890");
  assert.equal(spaced.kind, "barcode");
  assert.equal(spaced.barcode, "6221234567890");

  const gs1 = parseScanPayload("0106221234567890");
  assert.equal(gs1.kind, "gtin");
  assert.equal(gs1.barcode, "6221234567890");
});

test("gtin query parameters on a URL stay barcodes", () => {
  const parsed = parseScanPayload("https://example.com/pack?gtin=6221234567890");
  assert.equal(parsed.kind, "barcode");
  assert.equal(parsed.barcode, "6221234567890");
});

test("plain names and empty scans are unchanged", () => {
  assert.equal(parseScanPayload("").kind, "unknown");
  assert.equal(parseScanPayload("   ").kind, "unknown");
  const named = parseScanPayload("Concor");
  assert.equal(named.kind, "name");
  assert.equal(named.name, "Concor");
});

test("a slash-prefixed 13-digit code stays a GTIN lookup, not a product URL", () => {
  const parsed = parseScanPayload("/6221234567890");
  assert.equal(parsed.kind, "gtin");
  assert.equal(parsed.barcode, "6221234567890");
  assert.equal(parsed.catalogId, undefined);
});

test("medshub.tech QR payloads parse, bare host and scheme-less", () => {
  for (const raw of [
    "https://medshub.tech/drug/42/",
    "https://www.medshub.tech/medicines/42",
    "medshub.tech/drug/42",
  ]) {
    const parsed = parseScanPayload(raw);
    assert.equal(parsed.kind, "url", raw);
    assert.equal(parsed.catalogId, "42", raw);
  }
  assert.equal(parseScanPayload("/drug/42").catalogId, "42");
});
