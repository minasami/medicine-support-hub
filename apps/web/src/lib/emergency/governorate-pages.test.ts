/**
 * Invariants for the per-governorate pages.
 *
 * These pages exist to be found for local questions ("رقم مركز السموم في أسوان"), which means each
 * one must be a real page about that governorate: its own title naming it, its own heading, copy
 * written for it, numbers that reach it, and structured data that carries the checked date. They
 * also must never weaken the directory rule — every number on a page has an evidence URL and the
 * date it was read — because a page that ranks is worthless if the number on it is invented.
 *
 * Run: node --experimental-strip-types --test apps/web/src/lib/emergency/governorate-pages.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DIRECTORY_CHECKED_ON, HOTLINE_BY_ID } from "./directory.ts";
import { GOVERNORATES } from "./governorates.ts";
import {
  EMERGENCY_HUB_PATH,
  GOVERNORATE_PAGES,
  arabicDate,
  emergencyMachineData,
  governorateIdFromPath,
  governorateLinks,
  governorateNote,
  governorateNumberList,
  governoratePagePath,
  governoratePageSeo,
  neighbouringGovernorates,
  poisonHotlinesForGovernorate,
} from "./governorate-pages.ts";

test("every governorate has one page, with its own path, title and heading", () => {
  assert.equal(GOVERNORATE_PAGES.length, GOVERNORATES.length);
  const paths = new Set<string>();
  const titles = new Set<string>();
  for (const governorate of GOVERNORATES) {
    const page = governoratePageSeo(governorate.id);
    assert.ok(page, `${governorate.id} has no page`);
    assert.equal(page!.path, `${EMERGENCY_HUB_PATH}/${governorate.id}/`);
    assert.ok(page!.titleAr.includes(governorate.ar), `${governorate.id} title must name the governorate`);
    assert.ok(page!.headingAr.includes(governorate.ar), `${governorate.id} heading must name the governorate`);
    assert.ok(page!.titleAr.length <= 80, `${governorate.id} title is too long for a result: ${page!.titleAr.length}`);
    assert.ok(
      page!.descriptionAr.length >= 60 && page!.descriptionAr.length <= 210,
      `${governorate.id} description length is off: ${page!.descriptionAr.length}`,
    );
    assert.ok(!paths.has(page!.path), `duplicate path ${page!.path}`);
    assert.ok(!titles.has(page!.titleAr), `duplicate title ${page!.titleAr}`);
    paths.add(page!.path);
    titles.add(page!.titleAr);
  }
});

test("the copy is written per governorate, not one template with the name swapped in", () => {
  const notes = new Set<string>();
  for (const governorate of GOVERNORATES) {
    const note = governorateNote(governorate.id);
    assert.ok(note.ar.trim().length >= 40, `${governorate.id} note is too thin to be real copy`);
    assert.ok(note.en.trim().length >= 40, `${governorate.id} English note is too thin`);
    // The note has to say something beyond the governorate's own name.
    const withoutName = note.ar.replaceAll(governorate.ar, "").trim();
    assert.ok(withoutName.length >= 30, `${governorate.id} note says nothing but the name`);
    assert.ok(!notes.has(note.ar), `${governorate.id} reuses another governorate's note verbatim`);
    notes.add(note.ar);
  }
});

test("every number a page shows is a published number with its source and check date", () => {
  for (const governorate of GOVERNORATES) {
    const numbers = poisonHotlinesForGovernorate(governorate.id);
    assert.ok(numbers.length >= 1, `${governorate.id} shows no number at all`);
    for (const entry of numbers) {
      const known = HOTLINE_BY_ID.get(entry.id);
      assert.ok(known, `${governorate.id} shows ${entry.id}, which is not in the directory`);
      assert.ok(entry.dial, `${entry.id} has no dial string`);
      assert.ok(entry.evidenceUrl, `${entry.id} has no evidence URL`);
      assert.equal(entry.verifiedOn, DIRECTORY_CHECKED_ON, `${entry.id} check date`);
    }
    assert.ok(governorateNumberList(governorate.id).length > 0, `${governorate.id} number list is empty`);
  }
});

test("the page's structured data carries the organisation, the numbers, the area and the checked date", () => {
  for (const governorate of GOVERNORATES) {
    const page = governoratePageSeo(governorate.id)!;
    const graph = (page.jsonLd["@graph"] as Record<string, unknown>[]) || [];
    const webPage = graph.find((node) => node["@type"] === "MedicalWebPage");
    assert.ok(webPage, `${governorate.id} has no MedicalWebPage node`);
    assert.equal(webPage!.lastReviewed, DIRECTORY_CHECKED_ON);
    assert.equal(webPage!.dateModified, DIRECTORY_CHECKED_ON);
    assert.ok(String(webPage!.url).endsWith(`/emergency/${governorate.id}/`));

    const organisations = graph.filter((node) => node["@type"] === "MedicalOrganization");
    assert.equal(
      organisations.length,
      poisonHotlinesForGovernorate(governorate.id).length,
      `${governorate.id} must describe every centre it shows`,
    );
    for (const organisation of organisations) {
      assert.ok(organisation.telephone, `${governorate.id}: a centre without a telephone`);
      assert.ok(organisation.url, `${governorate.id}: a centre without a source URL`);
      assert.ok(organisation.areaServed, `${governorate.id}: a centre without an area served`);
    }
    assert.ok(
      graph.some((node) => node["@type"] === "EmergencyService" && node.telephone === "123"),
      `${governorate.id} must carry the ambulance number`,
    );

    // No commercial or clinical shape is allowed in here.
    const serialized = JSON.stringify(page.jsonLd);
    for (const forbidden of ["offers", "priceCurrency", "priceValidUntil", "availability", "dosage"]) {
      assert.ok(!serialized.includes(forbidden), `${governorate.id} structured data contains ${forbidden}`);
    }
  }
});

test("the machine-readable file describes the same directory", () => {
  const data = emergencyMachineData();
  assert.equal(data.checkedOn, DIRECTORY_CHECKED_ON);
  assert.equal(data.ambulance?.number, "123");
  assert.ok(data.ambulance?.source.startsWith("http"));
  assert.equal(data.governorates.length, GOVERNORATES.length);
  for (const governorate of data.governorates) {
    assert.ok(governorate.page.startsWith("https://medshub.tech/emergency/"));
    assert.ok(governorate.hotlineIds.length >= 1, `${governorate.id} has no hotline in the JSON`);
    assert.ok(governorate.numbers.every((number) => number.length > 0));
  }
  for (const hotline of data.hotlines) {
    assert.ok(hotline.source.startsWith("http"), `${hotline.id} has no source`);
    assert.equal(hotline.verifiedOn, DIRECTORY_CHECKED_ON);
    assert.ok(hotline.tel.startsWith("tel:"));
  }
  assert.ok(data.officialReferences.length >= 4);
  assert.ok(JSON.stringify(data).length > 2000);
});

test("path parsing only accepts governorates the site publishes", () => {
  assert.equal(governorateIdFromPath("/emergency/aswan"), "aswan");
  assert.equal(governorateIdFromPath("/emergency/aswan/"), "aswan");
  assert.equal(governorateIdFromPath("/emergency/kafr-el-sheikh"), "kafr-el-sheikh");
  assert.equal(governorateIdFromPath("/emergency"), null);
  assert.equal(governorateIdFromPath("/emergency/nowhere"), null);
  assert.equal(governorateIdFromPath("/emergency/aswan/extra"), null);
  assert.equal(governorateIdFromPath("/poisoning"), null);
});

test("internal links cover every page and never point at a page that does not exist", () => {
  const links = governorateLinks();
  assert.equal(links.length, GOVERNORATES.length);
  for (const link of links) {
    assert.equal(link.path, governoratePagePath(link.id));
    assert.ok(governoratePageSeo(link.id));
  }
  for (const governorate of GOVERNORATES) {
    const neighbours = neighbouringGovernorates(governorate.id);
    assert.equal(neighbours.length, 4);
    assert.ok(!neighbours.some((neighbour) => neighbour.id === governorate.id));
    for (const neighbour of neighbours) assert.ok(governoratePageSeo(neighbour.id));
  }
});

test("dates are shown in Arabic and never as a raw ISO string", () => {
  assert.equal(arabicDate(DIRECTORY_CHECKED_ON), "26 ديسمبر 2026");
  assert.equal(arabicDate("2026-01-05"), "5 يناير 2026");
  assert.equal(arabicDate("not-a-date"), "not-a-date");
});
