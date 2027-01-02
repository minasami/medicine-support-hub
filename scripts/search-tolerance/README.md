# Spelling-tolerant medicine search: measured matcher

Standalone prototype. **Not wired into the app.**

`matcher.mjs` builds an index of every distinct leading-brand string in the signed catalogue
(Arabic and Latin) and answers one query with the brand family it most plausibly means, or with
`null` when nothing is close enough or two different brands are equally close. Matching is
catalogue-constrained: exact brand, whole-word and truncated prefixes, Arabic sound-alike keys,
long-vowel skeletons, Latin sound keys, and OSA edit distance (1 edit for names up to 4 letters,
2 above). No language model, no external service.

`eval.mjs` measures it against the search that ships today (`apps/web/src/lib/catalog-search-core.ts`)
over the same snapshot, using the 22 medicines from the 30 Dec voice test and one realistic
misspelling per category: `dec30` (the typed misspelling that test used), `drop`, `swap`,
`variant` (أ/ا, ة/ه, ى/ي), `phonetic` (Egyptian sound spelling), `latin` (English brand in Latin script).

    node --experimental-strip-types --import ./scripts/search-tolerance/register.mjs \
      scripts/search-tolerance/eval.mjs

`register.mjs` only teaches node to resolve the app's extensionless TS imports.

## Thresholds shipped in the prototype

- `minScore` 0.80: below this, no answer.
- 0.85 floor when the matched brand string is 5 characters or fewer (short queries carry too little
  evidence: "اموكس" is one edit from both AMOXIL and EMOX).
- `strongScore` 0.94 with a 0.02 margin: a different brand scoring within 0.02 of the best answer
  makes the query ambiguous and the matcher abstains instead of guessing.
- Prefix credit 0.97 for a whole-word prefix, 0.95 for a truncated word up to 3 letters short.

## Wiring it in later (not done)

Run it only when the exact search returns few or no rows (the `total < FUZZY_MIN_EXACT` branch), so
the ~34 ms full-catalogue pass is paid on misses only; or build the brand index once alongside
`computeSearchKeys` in the catalog worker and keep it warm.
