# Clinical classification: which catalogue rows may enter a clinical path

Built 20 Dec 2026. Code: `apps/web/src/lib/clinical-classification.ts`. Migration:
`infra/aws-phase1/migrations/004-clinical-classification.sql`. Scripts: `scripts/catalog/classify-clinical.mjs`,
`scripts/catalog/validate-clinical-classification.mjs`, `scripts/catalog/parse-strengths-medicine.mjs`.

## The problem, measured

The catalogue is 85,920 rows and substantially a market price list. No field states what a row is, and the
field that looks like it should — `scientific_name` — is polluted in both directions:

| What the row records | Rows |
|---|---|
| a real named ingredient (`PARACETAMOL`, `AMOXICILLIN+CLAVULANIC ACID`) | 24,145 |
| the literal placeholder `Active Ingredient` | 14,423 |
| another formula placeholder (`SUN PROTECTION FORMULA`, `MILK FORMULA STAGE 1`, `LIVER SUPPORT FORMULA`) | ~250 |
| no ingredient at all | 47,352 |
| `product_type` populated (`medicine` 21,719, `cosmetic` 7,892, `fragrance` 2,344, `unknown` 47,647) | 38,000 |

`product_type` is the output of the UI classifier in `product-type.ts`, which defaults to `medicine` at
confidence 0.5 for any row it cannot read. That is a fine label and a bad safety gate.

Worse than the placeholder: consumer products carry their INCI ingredient list in the same field. 931 rows
with a "real named ingredient" are shampoos, sunscreens and hair oils — `ARGAN OIL+BIOTIN+CAVIAR+CAFFEINE` on a
shampoo, `AVOBENZONE+OCTOCRYLENE+ZINC OXIDE` on a sunscreen. An ingredient being present is necessary for
clinical use and nowhere near sufficient to call a row a medicine.

## What the flag is

One question per row: may this row enter a clinical path — be matched against an interaction rule, be offered
as an alternative to another medicine, be given dosing guidance? It is not a product taxonomy; `product-type.ts`
still answers "what is this" for the UI.

Two definitions decide every number below:

- **medicine** — a product whose action comes from a substance: a drug, or a supplement taken for a
  pharmacological effect (iron, vitamin D, a multivitamin). Cosmetics, fragrances, personal care, food, devices
  and household products are not medicines even when they list ingredients.
- **eligible** — medicine *and* a resolvable active ingredient. A medicine whose ingredient is missing or is a
  17-substance marketing list is still a medicine; it is not usable clinically yet, and it belongs in the queue.

## Rules, in order

| # | Rule | Class | Eligible |
|---|---|---|---|
| 1 | real ingredient, nothing consumer about the row | medicine | yes |
| 2 | real ingredient, but the row is a consumer product (INCI list) | not_medicine | no |
| 3 | real ingredient naming more than 4 substances (an ingredient list) | medicine | no |
| 4 | category names a consumer shelf | not_medicine | no |
| 5 | name names a consumer product or a device | not_medicine | no |
| 6 | category names a drug class (dotted tree path, drug-class word, Arabic drug class) | medicine | no |
| 7 | name carries a dosage form only a medicine has | medicine | no |
| 8 | explicit placeholder ingredient, nothing else to go on | not_medicine | no |
| 9 | nothing either way | unclassified | no |

The default is refusal: 9, and every path that is not 1, bars the row. A row with no classification is
`unclassified` and cannot enter a clinical path by omission.

## Counts (live catalogue, 20 Dec 2026)

| | Rows | Share |
|---|---|---|
| medicine | 23,608 | 27.5% |
| not_medicine | 34,603 | 40.3% |
| unclassified | 27,709 | 32.3% |
| **clinically eligible** | **19,194** | **22.3%** |
| medicine but not eligible (the queue) | 4,414 | 5.1% |

By rule: `no_evidence` 27,709 · `consumer_name` 21,638 · `ingredient_named` 19,194 · `ingredient_placeholder`
8,590 · `ingredient_list_on_consumer_product` 2,459 · `ingredient_list_unresolved` 2,196 · `consumer_category`
1,916 · `medicine_name` 1,879 · `clinical_category` 339.

## Accuracy against a person reading the rows

Two stratified samples (real ingredient / placeholder / neither), read row by row. Labels are in
`artifacts/catalog/clinical-validation-*.json`; the score is reproducible with the validator script.

| Sample | Rows scored | Precision | Recall | Accuracy |
|---|---|---|---|---|
| discovery, seed 20261220 (used to find vocabulary gaps, so optimistic) | 237 | 100% | 97.5% | 99.2% |
| validation, seed 20261221 (out of sample) | 118 | 97.6% | 97.6% | 98.3% |

Every mistake, with the rule that caused it:

- **massage gels and sprays** (2 of the 4 errors, both samples): `SULFAX PLUS MASSAGE GEL`, `SANOVIORA MASSAGE
  GEL`, `EVERSON MASSAGE SPRAY`. The consumer-category rule bars the `MASSAGE` shelf; a pharmacist would call a
  topical analgesic rub a medicine. They are barred, which is safe, and this is the main coverage loss.
- **a copper IUD** (`NOVA T CU200 I.U.D`): `COPPER` in the ingredient field makes it a medicine. It is a device.
- **an infant formula** (`FRANCE LAIT 1`): `MILK PRODUCTS.FIRST AGE` carries a dot like a therapeutic tree path.
  Fixed after the out-of-sample pass found it; the consumer shelf now wins over the dot.
- **a prefilled syringe of a biologic** (`NEUPOGEN`): the word `syringe` in the device list vetoed it. Fixed.

Known and deliberate: medicated shampoos, antiseptic washes and oral antiseptic sprays (e.g. `SELSUN BLUE`,
`SERVI LIGHT`-style washes) are barred by the consumer rule even though a pharmacy keeps them on the medicine
shelf. They are barred either way, so nothing unsafe reaches a clinical path; separating them from cosmetics
needs a drug-substance vocabulary, which is the next step and not a quick one.

One defect the live check found, fixed in the same day: the Arabic consumer list carried "كلور" (chlorine),
which sits inside "كلورايد" (chloride), and "معقم"/"مطهر" (antiseptic), which describe real medicines. Between
them they barred every Arabic-named chloride product and antiseptic solution, including sodium chloride I.V.
fluids and a levetiracetam tablet. Removing those four words recovered 180 medicines (eligible 19,014 →
19,194) with no change to the measured accuracy.

## Strength parsing on the rows that matter

Catalogue-wide, 16.0% of names parse (13,767 of 85,920) — the figure this work started from. Restricted to the
23,418 rows flagged medicine, and after reading the Arabic name as well as the English one:

| | Parsed | Share | High confidence |
|---|---|---|---|
| before (English name only, as `parse-strengths.mjs` does) | 13,095 | 55.9% | 12,528 |
| after (Arabic name fallback + Arabic-Indic digit normalisation) | 13,175 | 56.3% | 12,603 |
| eligible rows only | 12,158 | 63.9% | |

The Arabic name is not a second source of strength for most of this catalogue: it adds 80 rows, not thousands.
The remaining 10,243 failures are a data gap, not a parser gap:

| Cause | Rows |
|---|---|
| only a pack count, no dose | 4,074 |
| only a pack volume, no dose | 2,140 |
| no dose token anywhere in the name | 1,465 |
| only a pack weight, no dose | 1,353 |
| combination strength (two or more numbers share one unit) | 1,129 |
| multiple strengths in one name | 78 |
| multiple concentrations | 4 |

7,567 of the 10,243 (74%) are names that carry no strength at all. No parser can recover those; only a
regulator or company data can.

## How it stays automatic

1. **Schema default.** `catalog.medicines.clinical_class` is `NOT NULL DEFAULT 'unclassified'` and
   `clinical_eligible` is `NOT NULL DEFAULT false`. A row that arrives through the sync, an import or a
   contribution is barred without anyone doing anything.
2. **The classification dies with the text it described.** A trigger resets the row to `unclassified` when
   `name_en`, `name_ar`, `scientific_name`, `category` or `drug_class` changes, so a stale answer cannot ride on
   an edited row.
3. **The gate cannot be talked around.** A check constraint and the same trigger refuse `clinical_eligible` while
   the ingredient field is blank or a placeholder.
4. **The queue is visible.** `catalog.clinical_backlog` lists the medicines whose ingredient is unresolved and the
   rows never classified, with a reason. `artifacts/catalog/clinical-backlog.csv` is the same list for the 4,404
   medicines, 655 KB.
5. **The clinical surfaces read the gate.** `medicine-alternatives.ts` will not group a product as an alternative
   unless it is eligible. The medicine page's interaction section asks the gate before it asks whether the
   interaction dataset is published, and answers in the product's own terms: "no interaction check is shown"
   for a product that is not a medicine, and "this medicine's active ingredient is not recorded yet" for a
   medicine that has no resolvable ingredient. It does not tell a user what our classifier decided.

Not done, and it needs one step from someone with database access: running the classification over the 85,920
rows and filling the columns. `scripts/catalog/classify-clinical.mjs --emit-sql` writes the batch; the migration
has to be applied first. Until then the columns hold the default (barred) and the artefact is the evidence.
