# Emergency and poisoning: a verified directory of official sources

One Arabic-first screen at `/emergency` (aliases `/poisoning`, `/emergency/*`) that points people
at the organisations which publish emergency material, and puts the hotline numbers one tap away.

It carries **no clinical text of ours**: no first-aid protocol, no overdose-risk table, no
diagnosis, no dose, no advice about anyone's case. That is the point of the change made on
18 December 2026 — there is nothing for a clinician to sign, and nothing of ours that can go stale
inside a shipped bundle.

- Page: `apps/web/src/pages/emergency-care.tsx`
- Data: `apps/web/src/lib/emergency/directory.ts`
- Copy: `apps/web/src/lib/emergency/content.ts`
- Build guard: `scripts/emergency-bundle-check.mjs` + `apps/web/vite.config.ts`

## The screen

1. **The line that keeps it honest**, above everything: this page lists official numbers and
   sources, it is not medical advice about your case, and an unresponsive, not breathing or
   heavily bleeding person needs 123 now, not a page.
2. **123, on its own**, directly under the disclaimer: the one number that works in every
   governorate, before anything else on the page asks a question.
3. **Your governorate**: one select over Egypt's 27 governorates. It always shows 123 first, then
   the poison centres inside that governorate, the nearest published ones elsewhere, and the two
   Cairo centres whose own pages say they answer calls from across Egypt. Where a governorate has
   no centre with a published number, the card says so; where a centre exists but prints no number,
   the card names it and links its page. The choice is remembered in `localStorage`.
4. **Call now**: every hotline number as a `tel:` button — 123, Ain Shams, Cairo University,
   Alexandria, Zagazig, Mansoura, Tanta. Under each: what it is, where it is, the other numbers the
   organisation publishes, the organisation's own page the number was read on, and the date it was
   read.
5. **Centres with an official page but no published number**: Sohag and Menoufia, named with the
   link to their own page and the line that we do not print a number a centre does not publish.
6. **Official material in Arabic**: the Egyptian Health Council's first-aid guide, the Egyptian
   Drug Authority's adverse-reaction reporting service, Egyptian Red Crescent first-aid training.
7. **International references**: WHO EMRO's Arabic chemical-incident fact sheets, WHO's poisoning
   page, the IFRC first-aid guidelines.
8. A footer that says the page gives no medical advice, works nothing out and calculates nothing,
   that a number that does not answer means calling 123, and that the linked sites' content is
   theirs.

Every row shows its host and its check date before anyone taps it.

## The sourcing rule

- A hotline number ships only if it is printed on **the organisation's own page**, and the entry
  carries that URL as `evidenceUrl` plus the date it was read.
- A source that cannot be verified live does not ship. It is dropped and listed in the PR, not
  filled from a directory or from memory.
- `directory.test.ts` enforces this: https only, evidence URL on the same host as the entry, a
  check date on every entry, digits-only dial strings, a stated reason for every entry, no dose
  patterns, no diagnosis words, no "safe", and 15151 (the number that circulates online as a poison
  line but is Haier customer service) banned outright.

### What ships, and where each number came from (read 2026-12-26)

| Number | Organisation | Read on |
| --- | --- | --- |
| 123 | Egyptian Ambulance Organization | https://eao.gov.eg/home |
| 02 2683 1231 | Clinical Poison Centre, Ain Shams University (page also lists 02 2683 1417, 02 2683 1474, 02 2434 6744, 0105 013 6039) | https://www.asu.edu.eg/ar/pstd/52/page |
| 02 2364 7545 | Cairo University poison centre, Kasr Al-Ainy | https://ar.medicine.cu.edu.eg/nectr/ |
| 03 486 2244 | Alexandria Poison Centre (governorate page prints 4862244; we added the 03 so it dials from a mobile) | http://www.alexandria.gov.eg/services/Urgent.aspx |
| 0106 731 0371 | Poison Control Centre, Zagazig University (page also lists 055 238 5032) | http://www.pcc.zu.edu.eg/ |
| 0101 848 4384 | Clinical Toxicology Unit, Emergency Hospital, Mansoura University (page also lists 050 220 2772; says the line runs 24 hours) | https://medfac.mans.edu.eg/index.php/units-for/toxicology-lab1-fonics |
| 090071020 | Drug and Poison Information Centre, Faculty of Pharmacy, Tanta University (page also lists 040 3336007 and 040 3331577) | https://pha.tanta.edu.eg/units/Drug%20Information/contact.aspx |

Two of those organisations serve plain HTTP only (Alexandria's governorate portal, Zagazig's
centre), and the screen says so on their cards rather than dropping a number that works.

### Centres that publish no number

Named on the page with a link to their own site and no dial button:

- **Sohag** — Clinical and Environmental Poison Centre, Sohag University. Official page, no number
  on it (read 2026-12-26).
- **Menoufia** — Forensic Medicine and Clinical Toxicology Centre, Menoufia University Hospitals.
  Official page opens with no content and no number (read 2026-12-26).

Assiut (clinical toxicology department) and Aswan (forensic medicine and clinical toxicology
department) publish only a faculty fax or a general faculty line, not a poisoning number, so they
are not on the page; the report that shipped this change lists them.

### Governorates

`apps/web/src/lib/emergency/governorates.ts` maps all 27 governorates to the nearest published
centres, nearest first. That ordering is geographic, not medical, and the card never claims
otherwise. Every governorate ends with the two Cairo advice lines, so no governorate is left with
only a distant number and no way to get advice by phone.

### What was dropped, and why

- **137, the Ministry of Health emergency and critical care line.** Every page that states it in
  full is a newspaper or a hotline directory, both excluded by the rule. The ministry's own site
  carries it only in a July 2025 headline ("أرقام الرعاية العاجلة بديلة لرقم 137 بالمحافظات")
  whose article body would not open. Unverified, so it does not ship. If the ministry publishes a
  readable page, it goes in with that URL.
- **WHO EMRO's "Poisons" topic page** (`emro.who.int/health-topics/poisons/`). The URL is live but
  the body is an unfilled template ("MAXIMUM 150 WORDS…"), so it would have been an empty promise.
- **WHO's World directory of poison centres** (`apps.who.int/poisoncentres/`). Live, but the data
  is dated 28 February 2019 and there is no readable Egypt entry.
- **MSF medical guidelines.** Useful, but no poisoning chapter was verified for this pass.
- **The old shape entirely**: our five first-aid sections, the poisoning do / do-not list, the
  39-row overdose-risk table, the catalog lookup and the clinical review gate. The risk table was
  our own clinical claim, and the lookup existed to show it; with the directory there is no claim
  to review. `clinical-content.ts` is now an empty module kept only so the build can keep excluding
  it.

## Build-time exclusion, kept and simplified

`vite.config.ts` aliases `clinical-content.ts` to `clinical-stub.ts` in **every** build, so no
mode compiles clinical wording in. `scripts/emergency-bundle-check.mjs` runs as part of
`apps/web`'s build script, holds the sentences the retired draft used to contain, decodes `\uXXXX`
escapes, and fails the build if any of them appears in `dist/public`.

Current build: **397 files scanned, 0 clinical phrases**; the emergency chunk is 14.4 kB.

`bundle-gate.test.ts` tests the checker (a planted phrase is caught, an escaped phrase is caught, a
clean build is clean, non-text files skipped) and requires `vite.config.ts` to keep the alias and
to have no runtime gate that could compile the module back in.

## Tests

`pnpm run test:emergency` — 13 assertions across `directory.test.ts` and `bundle-gate.test.ts`,
wired into CI (`.github/workflows/ci.yml`) and into every build.

## What a pharmacist sees

- **Arabic**: the whole screen in Arabic and right-to-left — "الطوارئ والتسمم", "اتصل الآن" with
  the three numbers as large red call buttons, then "مادة رسمية بالعربية" and "مراجع دولية". Each
  row carries the organisation, one line on why it is there, the host and the check date. Numbers
  and dates are rendered left-to-right inside the Arabic layout so they read correctly.
- **English**: the same order and the same rows, with the organisations' English names, and a
  language chip on each reference (Arabic / English) so a pharmacist knows before tapping whether
  the page they land on is in Arabic.

## Not in scope

- No symptom checking, no dose, no interaction checking, no diagnosis, no personalisation, no
  storage.
- No "nearest poison centre": that needs a location, which is personal data. The two Cairo centres
  are listed, and a pharmacist outside Cairo uses 123 and the centre's own page.
- No claim that a number will answer. The page says the organisation's own page is the source of
  truth, and that a number that does not answer means calling 123.
