# Emergency care: poisoning and overdose lookup

One Arabic-first screen that answers "what is in this and is it dangerous" for an Egyptian
medicine, with the emergency numbers one tap away. Built December 2026 on the scoped form
approved on 18 December: catalog lookup + overdose-risk flag + verified numbers + five first-aid
skills in plain text. Not a first-aid library, not an interaction checker, not a symptom checker.

- Route: `/emergency` (aliases `/poisoning`, `/emergency/*`)
- Page: `apps/web/src/pages/emergency-care.tsx`
- Logic: `apps/web/src/lib/emergency/` (`clinical-content.ts` and `overdose-risk-rows.ts` are the
  clinical wording; a build replaces them with `*-stub.ts` unless the gate is open)
- Review pack for the clinician: `docs/emergency/REVIEW_PACK.md`

## The screen

1. **The mandatory line**, above the fold on every state: general first aid information, not
   advice about your case; if the person is unresponsive, not breathing or bleeding heavily, call
   123 now and do not delay to read the page.
2. **Numbers**: 123 (ambulance) as the primary red button, 137 (Ministry of Health emergency and
   critical care line), the Ain Shams poison centre, and the other governorates' poison centres
   behind one tap. Each entry carries its sources and the date it was checked.
3. **Lookup**: type a brand or ingredient, get the product name, its active ingredient text, and
   a risk line: high risk in overdose, needs attention, not classified in our list, or no
   ingredient data for this product.
4. **Poisoning do / do-not list**: no induced vomiting, nothing by mouth, no waiting for symptoms,
   take the box with you.
5. **Five skills**, collapsed: heavy bleeding, choking, unresponsive, seizure, allergic reaction
   with swelling. Signs, steps, do-nots, and a closing 123 line.

## How the hard constraints are enforced

| Constraint | Where it lives |
| --- | --- |
| Never personalises; nothing computed per person; nothing stored | No field for age, weight, symptoms or "who is this for" anywhere in `types.ts`; no `localStorage`/`sessionStorage`/`indexedDB`/`cookie`/`geolocation` in the feature (both asserted in `content-guard.test.ts`); the risk function takes the ingredient text and nothing else |
| No dose for a person, no mg/kg, no tablet counts, no calculators | `content-guard.test.ts` rejects `mg/kg`, `mg`, `ml`, tablet and spoon counts in every string the feature can render |
| No diagnosis language | Sections are titled by what you can see ("something stuck in the throat: cannot speak or breathe"), never by a condition; the guard rejects "diagnosis", "you have", "this is a poisoning" |
| Nothing that delays a call | Guard rejects monitoring windows and "wait and see"; the prohibitions (no induced vomiting, nothing by mouth, no waiting) are required to be present |
| Never "safe", "harmless", "no risk" | Guard rejects the English and Arabic words in every string |
| Disclaimer on every screen | `EmergencyDisclaimer` renders outside the review gate, above the numbers; the guard checks the page keeps it there |
| Nothing publishes before a clinician signs | The review gate below |
| Catalog failure must not read as "no such medicine" | `search.ts`: a connection error or a 6-second timeout becomes "the catalog cannot be reached, call 123", never "no results" |
| Numbers work when the API is down and offline | Numbers are static text in the bundle; `/emergency` is in the service-worker app shell; in the Play app the page is packaged with the APK |
| Works in the PWA and the Play WebView, in RTL | `tel:` links (already used elsewhere in the app), no external navigation, `ps-/pe-/text-start`, `rtl:rotate-180`, checked at 430px and 1100px in Arabic |

## The review gate

Two layers, because hiding text is not the same as not shipping it.

**Build time (the one that matters).** `apps/web/vite.config.ts` asks the same gate before the
build starts. While it is shut, Vite aliases `clinical-content.ts` and `overdose-risk-rows.ts` to
empty stubs, so the clinical wording is not in the module graph and cannot be in any chunk. An
unsigned build has no protocol text and no risk statements in its output at all: the emergency
chunk is 24.4 KB unsigned and 44.8 KB signed. `scripts/emergency-bundle-check.mjs` runs after
every build (it is part of `apps/web`'s `build` script), decodes `\uXXXX` escapes, and fails the
build if an unsigned build contains a single clinical phrase — or if a signed build contains
none. `bundle-gate.test.ts` tests that checker itself.

**Runtime.** `apps/web/src/lib/emergency/review.ts` + `review-approval.ts`.

- The clinical bundle is the protocol sections, the poisoning notes, the disclaimer wording and
  every overdose-risk row. Its SHA-256 is computed at build time and at runtime, from the same
  canonical JSON, so the build and the page cannot disagree.
- The page renders the clinical part only when `approved: true`, a named reviewer with a licence
  and specialty, a valid date, a scope covering every section, **and** a hash that matches the
  current content.
- Editing one character of one sentence changes the hash and closes the gate again
  (`review.test.ts` proves this).
- There is no flag, query parameter or build setting that opens it. The only path is a matching
  signature committed through a pull request. `?preview=1` renders the unreviewed draft **in
  development builds only** (`import.meta.env.DEV`), with a banner, so the reviewer can see the
  screen before signing.
- Unreviewed risk rows never render even if the gate is open: `assessOverdoseRisk` skips rows
  without `reviewed: true` and a citation, and the UI reports the ingredient as "not classified
  in our list" — a statement about our list, never about the medicine.

### Signing

1. `pnpm run emergency:review:hash` prints the bundle hash and the current gate state.
2. The reviewer edits `review-approval.ts`: `approved: true`, name, licence, specialty, date,
   `contentSha256` = the printed hash, `scope` = every section id plus `overdose_risk` and
   `disclaimer`.
3. The reviewer confirms or edits each risk row in `overdose-risk-rows.ts`: set `reviewed: true` and
   put the citation in `source`. Then run the hash again — the hash moves, so the signature must
   be taken after the row edits, not before.
4. Pull request. `pnpm run test:emergency` runs in CI, so a half-signed state fails the build.

## Numbers: what is verified and what is not

Verified against published sources on 2026-12-18 (each entry carries its own source URLs):

| Number | What it is | Source |
| --- | --- | --- |
| 123 | Ambulance, all governorates, 24h | Ministry of Health statements reported by Youm7 (Aug 2026), EgyptToday |
| 137 | Ministry of Health emergency and critical care line: ICU beds, incubators, poisoning reports. **Not** an ambulance dispatch | Vetogate (Aug 2025), Youm7 (May 2024) |
| 02 2683 1231 | Ain Shams University Clinical Poison Centre, Abbassia | Official ASU page; other published numbers kept as text |
| 02 2364 0402 | Cairo University National Centre for Clinical and Environmental Toxins | Youm7 (May 2024) |
| 03 486 2244 | Alexandria poison centre | Ahl Masr (2021) |
| 0101 848 4384 / 0112 557 2640 | Mansoura / Zagazig poison centres | Shbabbek (Apr 2025) |

**Still to do before launch:** every number has `callChecked: false`. Someone has to dial each one
and confirm a human answers, then flip that flag and add the date. The 15151 "poison hotline" that
circulates online is Haier customer service and a test forbids it from appearing.

The Ain Shams entry carries several published numbers (the official page lists 02 2683 1231 /
1417 / 1474 and 02 2434 6744; newspapers publish 02 2434 6127). The dial string uses the official
page's number and the others are shown as text. The reviewer should confirm which one actually
answers.

## "Nearest poison centre"

True nearest needs a location, and a location is something about the person, which the approved
scope rules out. Instead the screen shows the Cairo centres plus a one-tap list by governorate and
lets the person pick. Nothing is stored or computed. If Mena wants real nearest-centre behaviour
later, that is a scope change that needs its own decision.

## Catalog behaviour

- Search goes through `fetchMedicinesPage`, the same path the encyclopedia uses: the signed local
  catalog first (no network), then one bounded live query.
- A 503, an offline device, a thrown error or six seconds without an answer all produce the same
  visible state: "the medicine list cannot be reached right now… this is a catalog failure, not
  proof the medicine does not exist… call 123 now". The numbers stay above it.
- The catalog API has been returning 503 intermittently since 17 December 2026, which is why the
  failure state is a first-class state and not an afterthought.

## Tests and CI

`pnpm run test:emergency` — 43 assertions across six files:

- `content-guard.test.ts` — wording rules, structure, disclaimer placement, no storage, no
  personal fields.
- `review.test.ts` — the gate: unsigned, stale, partial scope, missing licence, no Web Crypto,
  and that editing one sentence changes the hash.
- `overdose-risk.test.ts` — unreviewed rows never render; combinations split; salt forms fold.
- `search.test.ts` — failure is never "no results"; timeout; dedupe.
- `numbers.test.ts` — sources, dates, digits-only dial strings, 15151 absent.
- `bundle-gate.test.ts` — the phrase scanner, `\uXXXX` decoding, and that the build config
  aliases both clinical modules while the gate is shut.

The step runs in `.github/workflows/ci.yml` and fails the build.

## Legal frame (from the 18 December scoping)

- Law 13 of 2025 on medical liability (in force 29 Oct 2025) counts consultations as medical
  services. The tool stays information by never personalising: no age, weight, symptoms, nothing
  stored.
- EDA rules: catalog lookup stays reference data and never pairs a condition with a named
  medicine.
- PDPL 151/2020 treats health data as sensitive, so the feature is stateless by construction.

## Deliberately not built

- No symptom checker, no "who is this for", no interaction checker, no dose calculator.
- No video, no general first-aid library (the IFRC app and the Egyptian Health Council guide
  already cover that, in Arabic and free).
- No login, no analytics events on this page, no saved history.
