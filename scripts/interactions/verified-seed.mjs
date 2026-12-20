/**
 * The verified seed: the interaction pairs that may be published today.
 *
 * Every entry is one claim taken from one FDA label, with the exact span it was taken from named by
 * two short anchors rather than copied text, so the build can prove the claim is still in the label
 * instead of trusting a quotation someone typed. `npm run verify:seed` (scripts/interactions/
 * build-verified-seed.mjs) fetches each label from openFDA by set id, extracts the span, refuses the
 * pair if the span is not there character for character, and writes the published file.
 *
 * Rules for adding a pair:
 *  - mode "span": the claim is a span of the label's own sentences. Both medicines must be named in
 *    the claim or in the excerpt around it.
 *  - mode "row": the label prints the claim as a table row. The row's subject (the label's own word
 *    for the other medicine) is named, and the row text is quoted verbatim.
 *  - severity must be defensible from the label wording: "contraindicated" only where the label says
 *    contraindicated, "major" for avoid / not recommended / serious risk wording.
 *  - nothing here is pharmacist-reviewed yet. The record says so; the review queue stays the gate for
 *    every pair not listed below.
 */

export const CHECKED_ON = "2026-12-20";
export const REVIEWED_BY = "MedS Hub label verification (agent check against the FDA label text)";

/** openFDA/DailyMed licence notes, carried into the published file. */
export const SOURCES = [
  {
    id: "openfda_label",
    name: "openFDA Drug Label API (FDA SPL)",
    url: "https://open.fda.gov/apis/drug/label/",
    license: "CC0 1.0 / public domain (US Government work); openFDA terms https://open.fda.gov/terms/",
    commercial_use: "allowed",
    used: true,
  },
  {
    id: "dailymed",
    name: "DailyMed (NLM) label pages — citation links",
    url: "https://dailymed.nlm.nih.gov/",
    license: "Public domain label content (FDA SPL); NLM terms https://www.nlm.nih.gov/web_policies.html",
    commercial_use: "allowed",
    used: true,
  },
  {
    id: "rxnorm",
    name: "RxNorm via RxNav REST API (normalization only)",
    url: "https://lhncbc.nlm.nih.gov/RxNav/APIs/RxNormAPIs.html",
    license: "RxNorm SAB=RXNORM content is free of UMLS licence restrictions",
    commercial_use: "allowed",
    used: false,
    note: "Not used by the verified seed: names come from the label text itself.",
  },
];

/**
 * a/b: ingredient names as the label writes them (the build normalizes them to subject keys).
 * label.setid: the FDA SPL set id the row cites.
 * label.name/effective: filled from the label at build time and asserted against these values.
 */
export const SEED = [
  {
    a: "linezolid", b: "sertraline", severity: "contraindicated",
    severityBasis: "label section drug_interactions: 'contraindicated in patients taking MAOIs, including MAOIs such as linezolid'",
    label: { setid: "205ecf52-8138-44a7-ad9a-b3aa7f4fa11a", effective: "20261207" },
    mode: "span",
    start: "Sertraline hydrochloride is contraindicated in patients taking MAOIs",
    end: "intravenous methylene blue",
  },
  {
    a: "linezolid", b: "venlafaxine", severity: "contraindicated",
    severityBasis: "label section drug_interactions: 'contraindicated in patients taking MAOIs, including MAOIs such as linezolid'",
    label: { setid: "0c404290-2806-4756-bca3-2d639b400963", effective: "20261028" },
    mode: "span",
    start: "Concomitant use of venlafaxine hydrochloride extended-release capsules is contraindicated",
    end: "intravenous methylene blue",
  },
  {
    a: "atomoxetine", b: "linezolid", severity: "contraindicated",
    severityBasis: "label section drug_interactions: 'Atomoxetine is contraindicated in patients taking MAOIs, including MAOIs such as linezolid'",
    label: { setid: "35b42f0c-a183-478b-bced-652dc12b33ec", effective: "20261203" },
    mode: "span",
    start: "Atomoxetine is contraindicated in patients taking MAOIs",
    end: "within 14 days",
  },
  {
    a: "colchicine", b: "itraconazole", severity: "contraindicated",
    severityBasis: "label section drug_interactions: 'Patients with renal or hepatic impairment: Contraindicated during and 2 weeks after itraconazole treatment'",
    label: { setid: "23126370-8d6a-4027-bd8f-860e2776ba3a", effective: "20260917" },
    mode: "row",
    rowSubject: "Colchicine",
    start: "Patients with renal or hepatic impairment: Contraindicated",
    end: "after itraconazole treatment",
  },
  {
    a: "colchicine", b: "ketoconazole", severity: "contraindicated",
    severityBasis: "label section drug_interactions: colchicine named in 'the following other drugs are contraindicated with ketoconazole tablets'",
    label: { setid: "1d598696-c6f3-4b7c-ad73-949d2089df35", effective: "20260810" },
    mode: "span",
    start: "the following other drugs are contraindicated with ketoconazole tablets",
    end: "simvastatin and colchicine",
  },
  {
    a: "ivabradine", b: "itraconazole", severity: "contraindicated",
    severityBasis: "label section drug_interactions: ivabradine row, 'Contraindicated during and 2 weeks after itraconazole treatment'",
    label: { setid: "23126370-8d6a-4027-bd8f-860e2776ba3a", effective: "20260917" },
    mode: "row",
    rowSubject: "Ivabradine",
    rowHead: "Ivabradine Ranolazine Contraindicated",
    start: "Contraindicated during and 2 weeks after itraconazole treatment",
    end: "after itraconazole treatment",
  },
  {
    a: "niacin", b: "simvastatin", severity: "major",
    severityBasis: "label section drug_interactions: 'Cases of myopathy and rhabdomyolysis have been observed'",
    label: { setid: "3f6fad0b-0278-433f-86db-761b673a5803", effective: "20260831" },
    mode: "span",
    start: "Cases of myopathy and rhabdomyolysis have been observed with concomitant use",
    end: "with simvastatin",
  },
  {
    a: "clopidogrel", b: "repaglinide", severity: "major",
    severityBasis: "label section drug_interactions: 'Avoid concomitant use of repaglinide with clopidogrel'",
    label: { setid: "6ae28683-28cc-408e-90f9-6a3dddfc668d", effective: "20251104" },
    mode: "span",
    start: "Clopidogrel increased repaglinide exposures",
    end: "with clopidogrel",
    ceEnd: "3.9 to 5.1 fold",
  },
  {
    a: "tacrolimus", b: "verapamil", severity: "major",
    severityBasis: "label section drug_interactions: verapamil named among mild or moderate CYP3A inhibitors that 'May increase tacrolimus whole blood trough concentrations'",
    label: { setid: "34ec4989-6933-4237-ae1e-50a0cb90a2fe", effective: "20261130" },
    mode: "span",
    start: "May increase tacrolimus whole blood trough concentrations",
    end: "QT prolongation)",
    excerptStart: "Mild or Moderate CYP3A Inhibitors: Clotrimazole",
    excerptEnd: "QT prolongation)",
  },
  {
    a: "phenytoin", b: "itraconazole", severity: "major",
    severityBasis: "label section drug_interactions: phenytoin row, 'Not recommended 2 weeks before and during itraconazole treatment'",
    label: { setid: "23126370-8d6a-4027-bd8f-860e2776ba3a", effective: "20260917" },
    mode: "row",
    rowSubject: "Phenytoin",
    rowHead: "Phenytoin a Not recommended",
    start: "Not recommended 2 weeks before and during itraconazole treatment",
    end: "during itraconazole treatment",
  },
  {
    a: "fentanyl", b: "itraconazole", severity: "major",
    severityBasis: "label section drug_interactions: fentanyl row, 'Not recommended during and 2 weeks after itraconazole treatment'",
    label: { setid: "23126370-8d6a-4027-bd8f-860e2776ba3a", effective: "20260917" },
    mode: "row",
    rowSubject: "Fentanyl",
    start: "Not recommended during and 2 weeks after itraconazole treatment",
    end: "after itraconazole treatment",
  },
  {
    a: "ivabradine", b: "verapamil", severity: "major",
    severityBasis: "label section drug_interactions: 'Avoid concomitant use of ivabradine and verapamil'",
    label: { setid: "18f6d349-8c5c-4443-ac65-16bf6619ecdc", effective: "20261203" },
    mode: "span",
    start: "Avoid concomitant use of ivabradine and verapamil",
    end: "ivabradine and verapamil",
  },
  {
    a: "levothyroxine", b: "orlistat", severity: "major",
    severityBasis: "label section drug_interactions: 'Levothyroxine: Avoid simultaneous coadministration'",
    label: { setid: "6240792b-9224-2d10-e053-2a91aa0a2c3e", effective: "20260930" },
    mode: "row",
    rowSubject: "Levothyroxine",
    rowHead: "Levothyroxine: Avoid simultaneous",
    start: "Avoid simultaneous coadministration with XENICAL",
    nameAliases: { orlistat: ["xenical"] },
    end: "coadministration with XENICAL",
  },
  {
    a: "colchicine", b: "verapamil", severity: "major",
    severityBasis: "label section drug_interactions: 'should be avoided due to the potential for serious and life-threatening toxicity'",
    label: { setid: "4cdda5d9-e13b-4ed6-8787-8342314dfe89", effective: "20261211" },
    mode: "span",
    start: "The concomitant use of colchicine capsules and CYP3A4 inhibitors",
    end: "life-threatening toxicity",
  },
  {
    a: "furosemide", b: "tobramycin", severity: "major",
    severityBasis: "label section drug_interactions: 'is not recommended due to possible enhancement of aminoglycoside toxicity'",
    label: { setid: "5563e8af-c6c9-42a2-974d-7d364a47f00a", effective: "20260729" },
    mode: "span",
    start: "Concomitant administration with ethacrynic acid, furosemide",
    end: "aminoglycoside toxicity",
    excerptStart: "Concurrent and/or sequential use of tobramycin inhalation solution",
    excerptEnd: "aminoglycoside toxicity",
  },
  {
    a: "lansoprazole", b: "tacrolimus", severity: "major",
    severityBasis: "label section drug_interactions: lansoprazole named among mild or moderate CYP3A inhibitors that 'May increase tacrolimus whole blood trough concentrations'",
    label: { setid: "34ec4989-6933-4237-ae1e-50a0cb90a2fe", effective: "20261130" },
    mode: "span",
    start: "May increase tacrolimus whole blood trough concentrations",
    end: "QT prolongation)",
    excerptStart: "Mild or Moderate CYP3A Inhibitors: Clotrimazole",
    excerptEnd: "QT prolongation)",
  },
  {
    a: "tamsulosin", b: "itraconazole", severity: "major",
    severityBasis: "label section drug_interactions: tamsulosin row, 'Not recommended during and 2 weeks after itraconazole treatment'",
    label: { setid: "23126370-8d6a-4027-bd8f-860e2776ba3a", effective: "20260917" },
    mode: "row",
    rowSubject: "Tamsulosin",
    start: "Not recommended during and 2 weeks after itraconazole treatment",
    end: "after itraconazole treatment",
  },
  {
    a: "tranexamic acid", b: "tretinoin", severity: "major",
    severityBasis: "label section drug_interactions: 'Tranexamic acid is not recommended in patients with acute promyelocytic leukemia taking all-trans retinoic acid'",
    label: { setid: "40e3e10f-a787-42f2-a2c0-0ce2cb1ab916", effective: "20261031" },
    mode: "span",
    start: "Tranexamic acid is not recommended in patients with acute promyelocytic leukemia",
    end: "effect of all-trans retinoic acid",
    nameAliases: { tretinoin: ["all-trans retinoic acid"] },
  },
];

/** Pairs considered and left out, with the reason. Printed by the build so the gap is visible. */
export const EXCLUDED = [
  { a: "itraconazole", b: "salmeterol", reason: "the row's sentence in the review sheet carries a dose-redaction marker inside it, so it is not verbatim; the label's own row text needs a separate check before it can go in" },
  { a: "aluminum hydroxide", b: "tacrolimus", reason: "the Egyptian catalogue has no product whose active ingredient is aluminum/aluminium hydroxide (0 rows either spelling), so the pair can never match a real product; left out rather than shipped dead" },
];
