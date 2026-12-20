/** Tests use EXAMPLE DATA: invented product names. Not clinical information. */
import test from "node:test";
import assert from "node:assert/strict";
import { doseTokens, parseForm, parseStrength } from "./catalog-strength.ts";

test("a clear single strength with a form is parsed at high confidence", () => {
  const r = parseStrength("EXAMPLEBRAND 50 MG 30 F.C. TABS.");
  assert.equal(r.value, 50);
  assert.equal(r.unit, "mg");
  assert.equal(r.form, "tablet");
  assert.equal(r.confidence, "high");
  assert.equal(r.reason, "single dose token with a form");
});

test("a strength without a form word is parsed, but only at medium confidence", () => {
  const r = parseStrength("EXAMPLEBRAND 500MG");
  assert.equal(r.value, 500);
  assert.equal(r.form, null);
  assert.equal(r.confidence, "medium");
});

test("a pack count is never a strength", () => {
  for (const name of ["PANADOL EXTRA 24 F.C. TAB", "EXAMPLE 100 TABLETS", "سويتال 100 قرص سكر"]) {
    const r = parseStrength(name);
    assert.equal(r.value, null, name);
    assert.equal(r.reason, "only a pack count, no dose", name);
  }
});

test("a pack volume or a tube weight is never a strength", () => {
  assert.equal(parseStrength("CALMINAL SYRUP 120 ML").reason, "only a pack volume, no dose");
  assert.equal(parseStrength("SAMONIL TOPICAL CREAM 100 GM").reason, "only a pack weight, no dose");
  assert.equal(parseStrength("CLAIROL HERBAL SH. 750 ML NORMAL").value, null);
});

test("a concentration is a strength, and its volume is not a second strength", () => {
  const r = parseStrength("UNITAXEL 30MG/5ML VIAL I.V INF.");
  assert.equal(r.value, 30);
  assert.equal(r.unit, "mg/ml");
  assert.equal(r.per, 5);
  assert.equal(r.form, "vial");
  assert.equal(r.confidence, "high");
});

test("two strengths in one name is a combination product and is left unparsed", () => {
  for (const name of ["SOKAPRIXAM 5MG/1.25MG/10MG 30 F.C. TABS.", "EXAMPLE 500MG+125MG CAPS"]) {
    const r = parseStrength(name);
    assert.equal(r.value, null, name);
    assert.match(r.reason, /multiple (strengths|concentrations)/, name);
  }
});

test("percentages count as a strength", () => {
  const r = parseStrength("EXAMPLEBETADINE 10% SOLUTION");
  assert.equal(r.value, 10);
  assert.equal(r.unit, "%");
  assert.equal(r.form, "solution");
});

test("Arabic names parse the same way as English ones", () => {
  const r = parseStrength("بلادوجرا اكس آر 50 مجم 30 قرص");
  assert.equal(r.value, 50);
  assert.equal(r.unit, "mg");
  assert.equal(r.form, "tablet");
});

test("a name with nothing dose-like says so instead of inventing a number", () => {
  const r = parseStrength("FUCHS TEDDY HARD TOOTH BRUSH");
  assert.equal(r.value, null);
  assert.equal(r.reason, "no dose token in the name");
  assert.equal(parseStrength("").reason, "empty name");
});

test("forms are normalised to one word, and an unknown form stays null", () => {
  assert.equal(parseForm("EXAMPLE 5MG/ML DROPS"), "drops");
  assert.equal(parseForm("EXAMPLE 20 MG SUPPOSITORIES"), "suppository");
  assert.equal(parseForm("EXAMPLE 1 G VIAL"), "vial");
  assert.equal(parseForm("EXAMPLE THING"), null);
});

test("doseTokens lists every candidate so a reviewer can see what was rejected", () => {
  assert.deepEqual(doseTokens("EXAMPLE 30MG/5ML VIAL 5 ML"), ["30mg/5"]);
  assert.deepEqual(doseTokens("EXAMPLE 10% CREAM"), ["10%"]);
});

test("a slash-joined strength list is a combination product, not one strength", () => {
  const r = parseStrength("BIOCARDIS HCT 80/12.5 MG 20 TAB.");
  assert.equal(r.value, null);
  assert.equal(r.reason, "combination strength (two or more numbers share one unit)");
  assert.equal(parseStrength("CO-AMOXICLAV 500/125 MG 21 F.C.TABS.").value, null);
  assert.equal(parseStrength("DOWNBETES TRIO 10/5/1000 MG 20 TABS").value, null);
});

test("an insulin ratio is not mistaken for a combination strength", () => {
  const r = parseStrength("HUMULIN 70/30 100 I.U. 5 CARTRIDGE");
  assert.equal(r.value, 100);
  assert.equal(r.unit, "iu");
});

test("a concentration keeps its own unit instead of being relabelled mg", () => {
  const r = parseStrength("BERIRAB P 1500I.U./10ML I.M INJ.");
  assert.equal(r.value, 1500);
  assert.equal(r.unit, "iu/ml");
  assert.equal(r.per, 10);
  assert.equal(parseStrength("ATROVENT 250MCG/2ML 20 UNIT DOSE INH. VIAL.").unit, "mcg/ml");
});

test("a discount percentage is not a strength", () => {
  for (const n of ["HAIR CODE 250 WET LOOK GEL 10% FREE BLUE TUBE", "VASELINE BODY LOTION 200 ML OFF 10 %", "GARNIER COLOR OFFER 15%"]) {
    assert.equal(parseStrength(n).value, null, n);
  }
});

test("a dot used as a thousands separator is read as thousands, and a real decimal is left alone", () => {
  assert.equal(parseStrength("BIOMED-D3 10.000 I.U. 30 TABS.").value, 10000);
  assert.equal(parseStrength("BIOTIN 10.000 MCG 100 TABS.").value, 10000);
  assert.equal(parseStrength("PREMARIN 0.625 MG 28 TABS").value, 0.625);
});

test("an Arabic unit word must end there, not start a longer Arabic word", () => {
  // "مجموعة" starts with "مجم"; it is not a milligram.
  assert.equal(parseStrength("BABY FARLIN. GFN2 مجموعة كاملة للطفل كود").value, null);
  assert.equal(parseStrength("بلادوجرا اكس آر 50 مجم 30 قرص").value, 50);
});

test("a concentration per gram keeps the gram", () => {
  const r = parseStrength("NIZAPEX 20MG/GM SHAMPOO 80 ML");
  assert.equal(r.unit, "mg/g");
  assert.equal(r.value, 20);
});

test("a percentage followed by OFFER is a promotion too", () => {
  assert.equal(parseStrength("EVA SUN & SEA SUN SCREEN (SPF+50) 200 ML 10% OFFER").value, null);
});

test("Arabic-Indic digits are read as digits, not ignored", () => {
  const r = parseStrength("مثالبراند ٥٠٠ مجم أقراص");
  assert.equal(r.value, 500);
  assert.equal(r.unit, "mg");
  assert.equal(r.form, "tablet");
  // A pack count written in Arabic-Indic digits is still a pack count.
  assert.equal(parseStrength("سويتال ١٠٠ قرص سكر").reason, "only a pack count, no dose");
});
