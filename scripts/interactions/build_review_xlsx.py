#!/usr/bin/env python3
"""Build the pharmacist review workbook (.xlsx) from the CSVs written by build-review-sheet.mjs.

    python3 scripts/interactions/build_review_xlsx.py [--dir artifacts/interactions/review-sheet] [--out review.xlsx]

Tabs: README, Candidates (one row per candidate), Ingredients. Upload to Google Drive (converts to a Google Sheet).
Needs openpyxl. Contains public FDA label text only — no secrets, no Rx data.
"""
import argparse, csv
from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

ap = argparse.ArgumentParser()
ap.add_argument("--dir", default="artifacts/interactions/review-sheet")
ap.add_argument("--out", default="artifacts/interactions/review-sheet/MedS-Hub-interactions-review.xlsx")
a = ap.parse_args()

def read(name):
    with open(f"{a.dir}/{name}", newline="", encoding="utf-8") as f:
        return list(csv.reader(f))

cand, ing = read("candidates.csv"), read("ingredients.csv")
H = cand[0]
col = {h: i + 1 for i, h in enumerate(H)}
n = len(cand)

README = [
    ("MedS Hub — interaction candidates: pharmacist review sheet", "title"),
    ("EDUCATIONAL DATA ONLY. These rows are candidates extracted by rules from official FDA label text (openFDA / DailyMed). Nothing here is published until you approve it. Nothing is ever shown as 'safe'.", "warn"),
    ("", None),
    ("What you are reviewing", "h"),
    (f"Candidates tab: {n-1} rows, one per candidate interaction, sorted contraindicated → major → moderate → minor. Each row quotes the label sentence it came from (dose numbers are removed automatically, but the filter is not perfect — check every row for dose-change advice) and links to the DailyMed label.", None),
    (f"Ingredients tab: the {len(ing)-1} active ingredients (top Egyptian products by count) with a link to the FDA label used.", None),
    ("", None),
    ("How to review a row (Candidates tab)", "h"),
    ("1. Read 'Clinical summary' and 'Label excerpt'. Open 'Citation link' if you need the full label. Check that the label really says this about THIS pair (the extraction is rule-based and can be wrong).", None),
    ("    What you see is what users will see: the app shows 'Clinical summary' (or your Edited summary), 'Why / mechanism', 'Management' and the 'Label excerpt' for every approved row. Read all four. If ANY of them tells a patient to change, stop, skip or adjust a dose, do not Approve as is — Reject, or write a neutral educational 'Edited summary' (the other texts are still shown; if they are the problem, Reject).", None),
    ("2. Check that the severity fits the label wording ('Source' column ends with the rule that set it). Rules: label Contraindications section or 'contraindicated / do not' wording → contraindicated; boxed warning, 'avoid / serious / not recommended' wording, or restrictive pregnancy/nursing wording → major; lab-test interference section → minor; any other mention → moderate. Change it in 'Edited severity' if the label says otherwise.", None),
    ("3. Pick a value in the Decision column (dropdown):", None),
    ("    Approve — publish this row as it is (or with your edits in the 'Edited …' columns).", None),
    ("    Reject — never publish this row (wrong drug, not about co-use, hypersensitivity only, too weak, etc.). Write the reason in Reviewer note.", None),
    ("    Edit — you want to change it but are not done. NOT published, and keeps its ingredients 'not covered'. When finished, change it to Approve (with Edited columns filled) or Reject.", None),
    ("    (blank) — not reviewed yet. Not published.", None),
    ("4. To approve with changes: fill 'Edited severity' (dropdown) and/or 'Edited summary', then set Decision = Approve. 'Edited summary' replaces 'Clinical summary' in the app; keep it educational. The importer REJECTS edited text that contains dose numbers, dose-change instructions, or claims such as 'safe' / 'no risk' / 'no interaction'.", None),
    ("5. Reviewer note is for you (kept in the sheet, never published).", None),
    ("", None),
    ("'Via WHO-ATC class?'", "h"),
    ("YES means the other drug was matched through a drug-class phrase in the label (e.g. 'NSAIDs') using WHO ATC class codes, not by name. These need extra care (the label may refer to the class generally) and are NOT published unless the owner confirms the WHO ATC licence terms and the publish step is run with --allow-class-matches. You can still Approve/Reject them now.", None),
    ("", None),
    ("Ingredients tab — marking coverage", "h"),
    ("When you have reviewed all candidates for an ingredient AND looked at its label (including anything the extraction left out), type Yes in 'Reviewed? (Yes)'. An ingredient is shown to users as 'covered' only if it is marked Yes AND every candidate involving it is Approved or Rejected. Otherwise the app says 'not yet in our interaction sources' for it — never 'no interaction'.", None),
    ("", None),
    ("When you finish (or want a partial publish)", "h"),
    ("File → Download → Comma-separated values, once for the Candidates tab and once for the Ingredients tab. Give both CSVs to the developer; they run scripts/interactions/publish-from-csv.mjs with your name and date. Any problem in the sheet stops the run and nothing is written. Publishing only writes a static file in a pull request; it is not deployed until the owner merges.", None),
    ("", None),
    ("Rules the app follows regardless of what you enter", "h"),
    ("• Only rows marked Approve are published.", None),
    ("• The empty result is always worded 'No known interaction found in our sources' with 'this does not mean it is safe'. The app never says safe.", None),
    ("• The educational disclaimer ('not medical advice; ask your pharmacist or doctor; never change a dose on your own') is always shown and is embedded in the published file.", None),
    ("• Do not paste patient data or prescriptions into this sheet.", None),
    ("", None),
    ("Sources: openFDA drug labels (CC0 / public domain) via DailyMed links; RxNorm for name matching. Excluded for licence reasons: DDInter (non-commercial), DrugBank (commercial).", None),
]

wb = Workbook()
ws = wb.active; ws.title = "README"
ws.column_dimensions["A"].width = 130
for i, (text, kind) in enumerate(README, 1):
    c = ws.cell(row=i, column=1, value=text)
    c.alignment = Alignment(wrap_text=True, vertical="top")
    if kind == "title": c.font = Font(bold=True, size=16)
    if kind == "h": c.font = Font(bold=True, size=12, color="1F4E79")
    if kind == "warn": c.font = Font(bold=True, color="9C0006"); c.fill = PatternFill("solid", fgColor="FFC7CE")

def sheet(name, rows, widths, wrap_cols, decision_cols):
    w = wb.create_sheet(name)
    for r in rows:
        w.append([None if v == "" else v for v in r])
        for cell in w[w.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = "s"  # never let label text be parsed as a formula
    hdr = PatternFill("solid", fgColor="1F4E79")
    for c in w[1]:
        c.font = Font(bold=True, color="FFFFFF"); c.fill = hdr
        c.alignment = Alignment(wrap_text=True, vertical="center")
    for h, width in widths.items():
        w.column_dimensions[w.cell(row=1, column=rows[0].index(h) + 1).column_letter].width = width
    for row in w.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=rows[0][c.column - 1] in wrap_cols, vertical="top")
    for h in decision_cols:
        w.cell(row=1, column=rows[0].index(h) + 1).fill = PatternFill("solid", fgColor="7F6000")
    w.auto_filter.ref = w.dimensions
    return w

wc = sheet("Candidates", cand, {
    "ID": 14, "Type": 22, "Subject A (medicine)": 20, "Subject B": 22, "Severity (rule-based)": 14, "Via WHO-ATC class?": 18,
    "Clinical summary (from label)": 60, "Why / mechanism (from label)": 40, "Label excerpt (dose text removed)": 60, "Decision": 12, "Reviewer note": 30,
    "Edited severity": 14, "Edited summary": 40, "Management (from label)": 40, "Source": 40, "Citation link": 40, "Flags": 16,
}, {"Clinical summary (from label)", "Why / mechanism (from label)", "Label excerpt (dose text removed)", "Management (from label)", "Reviewer note", "Edited summary", "Source"},
   ["Decision", "Reviewer note", "Edited severity", "Edited summary"])
wc.freeze_panes = wc.cell(row=2, column=5)
rng = lambda h: f"{wc.cell(row=2, column=col[h]).coordinate}:{wc.cell(row=n, column=col[h]).coordinate}"
dv = DataValidation(type="list", formula1='"Approve,Reject,Edit"', allow_blank=True, showErrorMessage=True, errorTitle="Decision", error="Use Approve, Reject or Edit (or leave blank).")
dv2 = DataValidation(type="list", formula1='"contraindicated,major,moderate,minor"', allow_blank=True, showErrorMessage=True, error="Use contraindicated, major, moderate or minor.")
wc.add_data_validation(dv); wc.add_data_validation(dv2)
dv.add(rng("Decision")); dv2.add(rng("Edited severity"))
sev = col["Severity (rule-based)"]
L = wc.cell(row=2, column=sev).column_letter
for val, color in [("contraindicated", "F4B6B6"), ("major", "F8CBAD"), ("moderate", "FFE699"), ("minor", "E2EFDA")]:
    wc.conditional_formatting.add(f"{L}2:{L}{n}", FormulaRule(formula=[f'${L}2="{val}"'], fill=PatternFill("solid", bgColor=color, fgColor=color)))
A = wc.cell(row=2, column=col["Via WHO-ATC class?"]).column_letter
wc.conditional_formatting.add(f"{A}2:{A}{n}", FormulaRule(formula=[f'LEFT(${A}2,3)="YES"'], fill=PatternFill("solid", bgColor="D9D2E9", fgColor="D9D2E9")))
D = wc.cell(row=2, column=col["Decision"]).column_letter
for val, color in [("Approve", "C6EFCE"), ("Reject", "FFC7CE"), ("Edit", "FFEB9C")]:
    wc.conditional_formatting.add(f"{D}2:{D}{n}", FormulaRule(formula=[f'${D}2="{val}"'], fill=PatternFill("solid", bgColor=color, fgColor=color)))
for r in range(2, n + 1):
    url = wc.cell(row=r, column=col["Citation link"])
    if isinstance(url.value, str) and url.value.startswith("https://"):
        url.hyperlink = url.value.split("\n")[0]

wi = sheet("Ingredients", ing, {"Ingredient key": 24, "RxNorm name": 24, "RxCUI": 10, "Egyptian products (count)": 12, "FDA label (DailyMed)": 50,
    "Label effective date": 12, "Candidates": 11, "Candidates via WHO-ATC class": 14, "Reviewed? (Yes)": 12, "Reviewer note": 40}, {"Reviewer note"}, ["Reviewed? (Yes)", "Reviewer note"])
wi.freeze_panes = "B2"
dvi = DataValidation(type="list", formula1='"Yes"', allow_blank=True, showErrorMessage=True, error='Type Yes or leave blank.')
wi.add_data_validation(dvi)
RL = wi.cell(row=1, column=ing[0].index("Reviewed? (Yes)") + 1).column_letter
dvi.add(f"{RL}2:{RL}{max(len(ing), 2)}")
wb.active = 0
wb.save(a.out)
print(a.out, "candidates", n - 1, "ingredients", len(ing) - 1)
