# Interactions checker

Educational checker for **medicine–medicine, medicine–food/drink, medicine–alcohol,
medicine–supplement/herb, medicine–condition (incl. pregnancy and breastfeeding) and
medicine–lab test** interactions.

- Route: `/interactions` (multi-item checker), plus an **Interactions** card on every medicine page.
- Pure logic: `apps/web/src/lib/interactions/` (`core.ts`, `keys.ts`, `label-extract.ts`, `vocabulary.ts`), unit tests with EXAMPLE DATA fixtures only.
- Data: a static, pharmacist-reviewed JSON file at `/data/interactions/interactions.v1.json`. **Zero Appwrite reads.**
  Until that file is published the UI shows "being reviewed by a pharmacist" and never shows unreviewed or example data.

## Wording rules (enforced in UI)
- Never "safe". Empty results say **"No known interaction found in our sources"** plus "this does not mean the combination is safe".
- Medicines whose ingredients were never checked against a source are shown as **"not yet in our interaction sources"**, not as "no interaction".
- Every result shows severity, what can happen, why (if the source says), what to do (source text; dose-specific text removed), the verbatim source excerpt, citation links and the pharmacist review date.
- Always shows the disclaimer: educational, not medical advice, ask your pharmacist; never change a dose yourself.
- Same active ingredient in two products is flagged separately ("can add up — ask your pharmacist").

## Identifiers (shared with the mood indicator, #392)
`subjectKey()` is imported from `mood-indicator/core.ts`. `ingredientKey()` adds INN folding (acetaminophen →
paracetamol, albuterol → salbutamol…), folds mineral salts to the mineral (potassium chloride → potassium,
ferrous sulfate → iron) so they meet the supplement vocabulary, and expands combination names
(co-trimoxazole → sulfamethoxazole + trimethoprim). Subject types are a superset of the mood indicator's
(`medicine_ingredient | food | food_ingredient` + `alcohol | supplement | condition | lab_test`), checked at compile time.
Egyptian brands map to ingredients through the catalog's `scientific_name`.

## Data pipeline
1. `pnpm run interactions:dryrun` → `artifacts/interactions/interactions-dryrun.json` (reviewable; nothing written to Appwrite).
   - Ranks ingredients by number of Egyptian products in the **static catalog snapshot** (no Appwrite scans).
   - Normalizes with **RxNorm** (RxCUI, IN name) and gets ATC classes from **RxClass**; skips vitamins/minerals/antiseptics/emollients (ATC A11/A12/D02/D08/M02/G02B…) and ingredients without a US label.
   - Fetches one current **FDA label** per ingredient from **openFDA** (Rx label preferred), cites it with its **DailyMed** set id.
   - Extracts candidates with fixed rules (below). Every record is `pending_review`, `last_reviewed: null`.
2. Pharmacist review — two interchangeable ways (see [review-sheet.md](./review-sheet.md)):
   - **Review sheet (recommended):** `pnpm run interactions:review-sheet` writes `candidates.csv` + `ingredients.csv`; `python3 scripts/interactions/build_review_xlsx.py` builds the workbook for Google Sheets. The pharmacist sets Decision = Approve / Reject / Edit per row and marks fully reviewed ingredients, then exports both tabs as CSV.
   - **JSON decisions:** `docs/interactions/review-decisions.json` (approve/reject/edit per record id, optional `severity` and `clinical_effect` override, `"_reviewed_ingredients": [...]`).
3. Publish — **only rows marked Approve are written** (reject, edit and blank never are):
   - From the sheet CSVs: `pnpm run interactions:publish-csv -- --candidates candidates.csv --ingredients ingredients.csv --reviewed-by "Name" [--review-date YYYY-MM-DD]` (dry run; add `--write` to write `apps/web/public/data/interactions/interactions.v1.json`).
   - From JSON: `pnpm run interactions:publish -- --decisions docs/interactions/review-decisions.json --write`.
   - Both validate (citations, deterministic ids, no dose text, no "safe" claims in edited text, reviewer + date, educational disclaimer embedded). Any problem stops the run and nothing is written.
   - An ingredient is published as covered only when **every** candidate involving it is approved or rejected, so a pending contraindication can never turn into "No known interaction found".
   - Class matches (`match_type: "class"`) are skipped unless `--allow-class-matches` is passed after the WHO ATC terms are confirmed.
   - The app refuses a file that contains any non-approved record or no records at all, and fetches it with `cache: "no-cache"`.

### Extraction and severity rules (label-derived, documented — no invented interactions)
A candidate exists only when the FDA label of one ingredient **names** the other subject, or names a **drug class**
(e.g. "NSAIDs", "MAOIs") that the other ingredient belongs to by ATC code (`match_type: "class"`, flagged for review).
Class phrases for the label drug's own class are ignored for that label.

| Where / wording in the label | Severity |
|---|---|
| Contraindications section | contraindicated |
| "contraindicated", "must not", "do not (co)administer/use" | contraindicated |
| Boxed warning | major |
| "avoid", "not recommended", "serious", "fatal", "life-threatening", "death" | major |
| Pregnancy / lactation section with restrictive wording (fetal harm, do not breastfeed…) | major (contraindicated if "contraindicated") |
| Drug/laboratory test interactions section | minor |
| Any other interaction mention | moderate |

Excluded (kept in the dry-run for review, never published): negative statements ("no clinically significant
interaction", "dose adjustment is not recommended"), hypersensitivity / cross-allergy statements, drug mentions
in Warnings without a co-administration context, and non-restrictive pregnancy/lactation text.
Mechanism and management come only from the sentence (or PLR table row) that names the pair. Severity wording is
read from that sentence plus its PLR "Clinical Impact"/"Intervention" cells. Management text with doses is dropped;
dose numbers and dose-change instructions in the excerpt, effect and mechanism are replaced with
"[dose information omitted — see the official label or ask your pharmacist]". `validateDataset` rejects any
shown field that still contains dose advice.

## Sources and licences
| Source | Use | Licence | Commercial use |
|---|---|---|---|
| openFDA drug label API (FDA SPL) | interaction, contraindication, warning, pregnancy/lactation, lab sections | CC0 / public domain (US Gov); https://open.fda.gov/terms/ | allowed |
| DailyMed (NLM) | citation links (set id) | public-domain label content; NLM web policies | allowed |
| RxNorm via RxNav | ingredient normalization (RxCUI) | RxNorm SAB=RXNORM, no UMLS restriction; RxNav ToS | allowed |
| RxClass (ATC) | class-phrase expansion only (codes, not published) | WHO ATC via RxClass — confirm WHOCC attribution before publishing class names | to confirm |
| NIH ODS fact sheets | planned for supplements | public domain | allowed — **not ingested** (API blocked by a bot challenge from the build network) |
| PubMed / Cochrane | pharmacist-added citations during review (links only) | abstracts are publisher-copyrighted | link only |
| DDInter 2.0 | **excluded** | CC BY-NC-SA 4.0 | not allowed |
| DrugBank | **excluded** | commercial licence | not allowed |
| RxNav interaction API | **not available** | retired by NLM 2024-01-02 | — |

## Known limits
- US labels: some Egyptian ingredients have no current US label (e.g. etoricoxib) → shown as "not yet in our sources".
- Rule-based extraction from free text has false positives/negatives; that is why nothing is shown before pharmacist review.
- Only ingredients in the top-100 list are matched by name; other drugs named in a label are not yet subjects.
