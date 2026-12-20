# Verified interaction seed — 20 December 2026

Written by `scripts/interactions/build-verified-seed.mjs` from `scripts/interactions/verified-seed.mjs`. Every row below was checked against the FDA label it cites on 2026-12-20: the claim was extracted from that label's own text and compared character for character. Re-run the script to re-prove it.

These 18 pairs passed the label check. **None of them is published.** The published file carries `records: []` and the review queue, and a pair moves into `records` only when a pharmacist's decision is recorded.

A character-for-character match proves the source sentence exists; it does not make it a clinical decision, and openFDA's own terms say its data must not be relied on for medical care.

| Pair | Severity | Label set id | Label effective | Claim as published |
| --- | --- | --- | --- | --- |
| linezolid + sertraline | contraindicated | `205ecf52-8138-44a7-ad9a-b3aa7f4fa11a` | 20261207 | Sertraline hydrochloride is contraindicated in patients taking MAOIs, including MAOIs such as linezolid or intravenous methylene blue. |
| linezolid + venlafaxine | contraindicated | `0c404290-2806-4756-bca3-2d639b400963` | 20261028 | Concomitant use of venlafaxine hydrochloride extended-release capsules is contraindicated in patients taking MAOIs, including MAOIs such as linezolid or intravenous methylene blue. |
| atomoxetine + linezolid | contraindicated | `35b42f0c-a183-478b-bced-652dc12b33ec` | 20261203 | Atomoxetine is contraindicated in patients taking MAOIs, including MAOIs such as linezolid or intravenous methylene blue, or in patients who stopped an MAOI within 14 days. |
| colchicine + itraconazole | contraindicated | `23126370-8d6a-4027-bd8f-860e2776ba3a` | 20260917 | Colchicine — patients with renal or hepatic impairment: Contraindicated during and 2 weeks after itraconazole treatment. |
| colchicine + ketoconazole | contraindicated | `1d598696-c6f3-4b7c-ad73-949d2089df35` | 20260810 | The following other drugs are contraindicated with ketoconazole tablets: methadone, disopyramide, dronedarone, ergot alkaloids such as dihydroergotamine, ergometrine, ergotamine, methylergometrine, irinotecan, lurasidone, oral midazolam, alprazolam, triazolam, felodipine, nisoldipine, ranolazine, tolvaptan, eplerenone, lovastatin, simvastatin and colchicine. |
| ivabradine + itraconazole | contraindicated | `23126370-8d6a-4027-bd8f-860e2776ba3a` | 20260917 | Ivabradine — contraindicated during and 2 weeks after itraconazole treatment. |
| niacin + simvastatin | major | `3f6fad0b-0278-433f-86db-761b673a5803` | 20260831 | Cases of myopathy and rhabdomyolysis have been observed with concomitant use of lipid modifying dosages of niacin-containing products (≥1 gram/day niacin) with simvastatin. |
| clopidogrel + repaglinide | major | `6ae28683-28cc-408e-90f9-6a3dddfc668d` | 20251104 | Clopidogrel increased repaglinide exposures by 3.9 to 5.1 fold. |
| tacrolimus + verapamil | major | `34ec4989-6933-4237-ae1e-50a0cb90a2fe` | 20261130 | May increase tacrolimus whole blood trough concentrations and increase the risk of serious adverse reactions (e.g., neurotoxicity, QT prolongation). |
| phenytoin + itraconazole | major | `23126370-8d6a-4027-bd8f-860e2776ba3a` | 20260917 | Phenytoin — not recommended 2 weeks before and during itraconazole treatment. |
| fentanyl + itraconazole | major | `23126370-8d6a-4027-bd8f-860e2776ba3a` | 20260917 | Fentanyl — not recommended during and 2 weeks after itraconazole treatment. |
| ivabradine + verapamil | major | `18f6d349-8c5c-4443-ac65-16bf6619ecdc` | 20261203 | Avoid concomitant use of ivabradine and verapamil. |
| levothyroxine + orlistat | major | `6240792b-9224-2d10-e053-2a91aa0a2c3e` | 20260930 | Levothyroxine — avoid simultaneous coadministration with XENICAL. |
| colchicine + verapamil | major | `4cdda5d9-e13b-4ed6-8787-8342314dfe89` | 20261211 | The concomitant use of colchicine capsules and CYP3A4 inhibitors (e.g., clarithromycin, ketoconazole, grapefruit juice, erythromycin, verapamil, etc.) should be avoided due to the potential for serious and life-threatening toxicity. |
| furosemide + tobramycin | major | `5563e8af-c6c9-42a2-974d-7d364a47f00a` | 20260729 | Concomitant administration with ethacrynic acid, furosemide, urea, or intravenous mannitol is not recommended due to possible enhancement of aminoglycoside toxicity. |
| lansoprazole + tacrolimus | major | `34ec4989-6933-4237-ae1e-50a0cb90a2fe` | 20261130 | May increase tacrolimus whole blood trough concentrations and increase the risk of serious adverse reactions (e.g., neurotoxicity, QT prolongation). |
| tamsulosin + itraconazole | major | `23126370-8d6a-4027-bd8f-860e2776ba3a` | 20260917 | Tamsulosin — not recommended during and 2 weeks after itraconazole treatment. |
| tranexamic acid + tretinoin | major | `40e3e10f-a787-42f2-a2c0-0ce2cb1ab916` | 20261031 | Tranexamic acid is not recommended in patients with acute promyelocytic leukemia taking all-trans retinoic acid for remission induction because of possible exacerbation of the procoagulant effect of all-trans retinoic acid. |

## Left out, and why

- **itraconazole + salmeterol** — the row's sentence in the review sheet carries a dose-redaction marker inside it, so it is not verbatim; the label's own row text needs a separate check before it can go in
- **aluminum hydroxide + tacrolimus** — the Egyptian catalogue has no product whose active ingredient is aluminum/aluminium hydroxide (0 rows either spelling), so the pair can never match a real product; left out rather than shipped dead

## What still needs the review to clear

- The other rows in the "openFDA feed 500" tab have no decision. They are not published and never will be until a pharmacist marks them.
- No ingredient is marked fully reviewed, so nothing anywhere answers "no known interaction". Marking an ingredient reviewed requires every candidate pair involving it to be decided, which is what `buildPublished` enforces.
- The pharmacist's decision also overrides anything here: a rejected pair disappears from the file the next time it is rebuilt.
