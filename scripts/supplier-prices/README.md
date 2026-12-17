# Supplier prices

A supplier hands us their price list to reach pharmacies. That is the deal behind
the 2% model, and it is the only price source that can scale: the Authority will
never give us 85,920 prices, but a supplier will give us their own.

This folder is the pipeline. It is deliberately a script plus a stored contract,
not a black box: every step is reviewable and every refusal is written down.

## What is here

| File | What it does |
|---|---|
| `match.mjs` | Reads a supplier list (CSV, Arabic or English headers), matches each row to a catalogue product, and writes `matched.csv`, `unmatched.csv`, `report.json`. |
| `fixtures/sample-supplier-list.csv` | A ten-row test fixture. **Not a real quote** - it exists so the pipeline can be run and reviewed end to end. |
| `catalog-snapshot.json` | The catalogue rows the matcher runs against, captured from the catalogue's own search. A file, so a match can be reproduced and argued with. |

Schema: `supabase/migrations/20261216_supplier_price_lists.sql` (supplier lists and
rows, plus the pharmacist-facing comparison view) and
`supabase/migrations/20261216_medicine_reference_prices.sql` (the registered
reference price). The two live in separate tables on purpose: a supplier price is
a commercial offer, a reference price is the Authority's registered pack price,
and a pharmacist has to see which is which.

## The rules the matcher enforces

1. **A row that is not a confident, unambiguous match gets no price.** Unmatched is
   a result, not a failure. `unmatched.csv` is the worklist for a human.
2. **A variant is a different product.** If the catalogue row carries a modifier the
   supplier did not write (`xr`, `er`, `forte`, `plus`, `amlo`, `cold`, `advance`,
   `optizorb`, ...), the row is refused. `Glucophage 500` does not match
   `Glucophage Xr 500`.
3. **The pack must agree.** A stated pack size that contradicts the catalogue row is
   refused, not adjusted. A price against the wrong pack is worse than no price.
4. **Two candidates within 0.08 of each other is an ambiguity, not a win.** Both are
   refused.
5. **Nothing is published without a source, an effective date and a pack.**
   `supplier_price_rows` has check constraints for the last two; the loader must
   supply the first.

## Running it

```bash
node scripts/supplier-prices/match.mjs \
  --list scripts/supplier-prices/fixtures/sample-supplier-list.csv \
  --catalog scripts/supplier-prices/catalog-snapshot.json \
  --supplier "Supplier name" --effective 2026-12-16 --out /tmp/supplier-out
```

`--catalog` is a snapshot of the catalogue's own search results, `[{name, strength,
pack, price_egp, url}]`. Regenerate it by querying the catalogue for each distinct
product name in the supplier list and recording the top rows verbatim.

## Result on the fixture, 16 Dec 2026

6 of 10 rows matched (60%). The four refusals, each with its reason:

| Row | Reason | What a human does |
|---|---|---|
| `AUGMENTEN ES-600` | no confident candidate (0.435) | fix the spelling to `AUGMENTIN ES-600`, re-run |
| `Panadol` (no strength) | no confident candidate (0.800) | the supplier must say which Panadol; the catalogue has 20 variants |
| `Glucophage 500` (30 tablets) | pack mismatch | catalogue has plain Glucophage 500 in 50 tablets only; ask the supplier which pack they mean |
| `Cataflam 50` | no confident candidate (0.710) | catalogue writes `20 Sugar C.tabs.`, which the tokenizer splits badly; a small tokenizer fix, then it matches |

A 60% first-pass rate on a hand-made fixture is the honest number, and the failures
are the interesting rows, not noise.

## The two screens this needs

**1. Supplier submission** (`/supplier/prices`, Arabic first)

> **أسعارك على MedS Hub**
> ارفع قائمة أسعارك، ونعرضها للصيدليات في كل محافظة — مجانًا. العمولة ١٥٪ من أول شهر
> فقط لو عيّنت حد من خلال المنصة.
>
> اسم الشركة · اسم المسؤول · رقم الموبايل · تاريخ القائمة · العملة
> [ارفع ملف Excel أو CSV] أو [املأ الجدول]
> الأعمدة المطلوبة: الاسم التجاري · التركيز · العبوة · السعر
> بعد الرفع نراجع كل صف ونرد عليك بالصفوف اللي ما قدرناش نطابقها، مش بنسيبها تتجاهل.

Stored as `supplier_price_lists` + `supplier_price_rows` with `source_kind='upload'`.
The supplier sees the match report, not a black hole.

**2. Pharmacist view, on the product page**

> **السعر المرجعي (هيئة الدواء المصرية)** — ٢١٠٫٠٠ ج.م · عبوة ١٤ قرص
> مسجّل لدى الهيئة · آخر استعلام ١٦ ديسمبر ٢٠٢٦
>
> **عروض الموردين** — من ٢٠٥٫٠٠ ج.م
> النيل للتوزيع · سعر ساري من ١٦ ديسمبر ٢٠٢٦ · [اطلب عرض سعر]

Two blocks, always two blocks, never merged into one number. The comparison is the
product: the pharmacist sees what the Authority says the pack costs and what this
supplier charges for it.

## Why the Authority's price is per product, by hand

The Egyptian Drug Authority publishes no consolidated price list. Its databases page lists twelve tools and
none of them is a price list; its periodic lists, committee decisions and decision 480/2026 (Official Gazette
210, 23 Sep 2026) carry rules, not prices; the pricing gate is company login only. The one official
per-product price is inside EDDB, the registered-drugs search: each product's detail page has a Packages
table with Pack and Price, and a Pricing Status field.

EDDB requires a two-character image captcha on every search submit, has no API, no export and no bulk
download. Reading 85,920 prices would mean solving that captcha 85,920 times. We do not do that, and
nothing here automates around it. That is the whole reason the supplier path exists: a supplier hands over
their own list, which is the only price source that scales.

So reference prices arrive one product at a time, read by a person, with the retrieval timestamp recorded on
the row. infra/aws-pharmalink/migrations/052-reference-price-seed.sql is the first four.
