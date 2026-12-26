import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAnswer, findGovernorate, loadDirectory, normalisePlace } from "../lib/emergency.mjs";
import { TOOLS, callTool } from "../lib/tools.mjs";

// A small fixture shaped exactly like the published file
// (https://medshub.tech/data/emergency/poison-centres.v1.json, written by scripts/prerender-emergency.mjs).
const DATA = {
  version: "1.0.0",
  page: "https://medshub.tech/emergency",
  checkedOn: "2026-12-26",
  country: "EG",
  ambulance: {
    organisationAr: "هيئة الإسعاف المصرية",
    organisationEn: "Egyptian Ambulance Organization",
    number: "123",
    tel: "tel:123",
    source: "https://eao.gov.eg/home",
    verifiedOn: "2026-12-26",
  },
  hotlines: [
    {
      id: "poison-cairo-university",
      organisationAr: "المركز القومي للسموم — جامعة القاهرة",
      organisationEn: "Cairo University poison centre",
      whatAr: "استشارة في حالات التسمم",
      whatEn: "Poisoning advice",
      governorateId: "cairo",
      placeAr: "القاهرة — المنيل",
      placeEn: "Cairo — Manial",
      display: "02 2364 7545",
      tel: "tel:0223647545",
      source: "https://ar.medicine.cu.edu.eg/nectr/",
      verifiedOn: "2026-12-26",
      alsoPublished: [],
      noteAr: null,
      noteEn: null,
    },
    {
      id: "poison-alexandria",
      organisationAr: "مركز الإسكندرية للسموم",
      organisationEn: "Alexandria Poison Centre",
      whatAr: "استشارة في حالات التسمم — الإسكندرية",
      whatEn: "Poisoning advice — Alexandria",
      governorateId: "alexandria",
      placeAr: "الإسكندرية",
      placeEn: "Alexandria",
      display: "03 486 2244",
      tel: "tel:034862244",
      source: "http://www.alexandria.gov.eg/services/Urgent.aspx",
      verifiedOn: "2026-12-26",
      alsoPublished: [],
      noteAr: null,
      noteEn: null,
    },
  ],
  centresWithoutPublishedNumber: [
    {
      id: "centre-sohag",
      organisationAr: "مركز السموم — جامعة سوهاج",
      organisationEn: "Sohag University poison centre",
      governorateId: "sohag",
      source: "https://env.sohag-univ.edu.eg/",
      verifiedOn: "2026-12-26",
    },
  ],
  governorates: [
    {
      id: "cairo",
      nameAr: "القاهرة",
      nameEn: "Cairo",
      page: "https://medshub.tech/emergency/cairo/",
      hotlineIds: ["poison-cairo-university"],
      numbers: ["02 2364 7545"],
      centresWithoutNumber: [],
    },
    {
      id: "alexandria",
      nameAr: "الإسكندرية",
      nameEn: "Alexandria",
      page: "https://medshub.tech/emergency/alexandria/",
      hotlineIds: ["poison-alexandria"],
      numbers: ["03 486 2244"],
      centresWithoutNumber: [],
    },
    {
      id: "aswan",
      nameAr: "أسوان",
      nameEn: "Aswan",
      page: "https://medshub.tech/emergency/aswan/",
      hotlineIds: ["poison-cairo-university"],
      numbers: ["02 2364 7545"],
      centresWithoutNumber: [],
    },
    {
      id: "sohag",
      nameAr: "سوهاج",
      nameEn: "Sohag",
      page: "https://medshub.tech/emergency/sohag/",
      hotlineIds: ["poison-cairo-university"],
      numbers: ["02 2364 7545"],
      centresWithoutNumber: ["centre-sohag"],
    },
  ],
};

describe("poison_centres: finding a governorate", () => {
  it("accepts the English name, the Arabic name, the id, and Arabic spelled without hamza", () => {
    for (const query of ["Aswan", "أسوان", "اسوان", "aswan", "محافظة أسوان", "  ASWAN "]) {
      assert.equal(findGovernorate(DATA, query)?.id, "aswan", `query ${JSON.stringify(query)}`);
    }
    assert.equal(findGovernorate(DATA, "الاسكندريه")?.id, "alexandria");
    assert.equal(findGovernorate(DATA, "Port Said"), null);
  });

  it("normalises the things people actually type", () => {
    assert.equal(normalisePlace("الإسكندرية"), normalisePlace("الاسكندريه"));
    assert.equal(normalisePlace("محافظة القاهرة"), normalisePlace("القاهرة"));
  });
});

describe("poison_centres: the answer", () => {
  it("answers a governorate with its numbers, the source of each, and the checked date", () => {
    const answer = buildAnswer(DATA, { governorate: "أسوان" });
    assert.equal(answer.found, true);
    assert.equal(answer.governorate.id, "aswan");
    assert.equal(answer.checkedOn, "2026-12-26");
    assert.equal(answer.numbers.length, 1);
    const [number] = answer.numbers;
    assert.equal(number.number, "02 2364 7545");
    assert.equal(number.tel, "tel:0223647545");
    assert.match(number.source, /^https:\/\/ar\.medicine\.cu\.edu\.eg/);
    assert.equal(number.verifiedOn, "2026-12-26");
    assert.equal(answer.ambulance.number, "123");
    assert.ok(answer.disclaimer.length > 40);
    assert.match(answer.rule, /never invent a number/i);
  });

  it("says when the centre is not in that governorate, rather than implying it is local", () => {
    const aswan = buildAnswer(DATA, { governorate: "aswan" });
    assert.equal(aswan.hasLocalCentre, false);
    const cairo = buildAnswer(DATA, { governorate: "cairo" });
    assert.equal(cairo.hasLocalCentre, true);
  });

  it("names a centre that publishes no number instead of inventing one", () => {
    const sohag = buildAnswer(DATA, { governorate: "sohag" });
    assert.equal(sohag.centresWithoutPublishedNumber.length, 1);
    assert.equal(sohag.centresWithoutPublishedNumber[0].organisation, "Sohag University poison centre");
    assert.ok(sohag.centresWithoutPublishedNumber[0].source.startsWith("http"));
  });

  it("returns the whole country when no governorate is given", () => {
    const answer = buildAnswer(DATA, {});
    assert.equal(answer.scope, "egypt");
    assert.equal(answer.centres.length, 2);
    assert.equal(answer.governorates.length, 4);
    assert.equal(answer.ambulance.number, "123");
  });

  it("answers in Arabic when asked, and still returns both organisation names", () => {
    const answer = buildAnswer(DATA, { governorate: "cairo", language: "ar" });
    assert.equal(answer.numbers[0].organisation, "المركز القومي للسموم — جامعة القاهرة");
    assert.equal(answer.numbers[0].organisationEn, "Cairo University poison centre");
    assert.match(answer.disclaimer, /123/);
  });

  it("does not answer for a place it does not hold", () => {
    const answer = buildAnswer(DATA, { governorate: "Giza" });
    assert.equal(answer.found, false);
    assert.equal(answer.numbers, undefined);
    assert.ok(answer.governorates.length >= 1);
  });
});

describe("poison_centres: failing closed", () => {
  it("throws instead of answering when the published data cannot be loaded", async () => {
    const failing = async () => ({ ok: false, status: 503 });
    await assert.rejects(() => loadDirectory(failing));
  });

  it("turns a load failure into an instruction to call 123, not a guess", async () => {
    // Point the module at an unreachable URL for this call only.
    const original = process.env.MSH_EMERGENCY_DATA_URL;
    process.env.MSH_EMERGENCY_DATA_URL = "https://127.0.0.1:9/emergency.json";
    try {
      const result = await callTool("poison_centres", { governorate: "aswan" });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /123/);
      assert.match(result.content[0].text, /Do not answer with a number from memory/i);
    } finally {
      if (original === undefined) delete process.env.MSH_EMERGENCY_DATA_URL;
      else process.env.MSH_EMERGENCY_DATA_URL = original;
    }
  });
});

describe("poison_centres: the tool is advertised", () => {
  it("is in the tool list, read-only, with a governorate input", () => {
    const tool = TOOLS.find((item) => item.name === "poison_centres");
    assert.ok(tool, "poison_centres is missing from TOOLS");
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.ok(tool.inputSchema.properties.governorate);
    assert.match(tool.description, /123/);
  });
});
