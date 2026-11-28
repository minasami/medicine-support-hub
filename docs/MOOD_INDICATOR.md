# Mood indicator (research + community + confidence gate)

Status: **built behind `VITE_MOOD_INDICATOR_ENABLED` (default off)**. The Appwrite tables and the
`mood-indicator-service` function are a proposal and do not exist yet. See
[proposals/mood-indicator-appwrite.md](proposals/mood-indicator-appwrite.md).

The panel shows, for each subject and each of five moods (anxiety, low mood, irritability, sleep
disruption, euphoria): a blue research bar, a purple community bar and a combined indicator. The combined
number only appears when confidence passes the gate. A subject is an active medicine ingredient, a food or
a food ingredient (`subject_type: medicine_ingredient | food | food_ingredient`). Egyptian brands map to
their active ingredient(s) through `scientific_name` (`ingredientKeysFromScientificName`).

Educational, not medical advice. Users can never recommend dose changes: reports with dose advice are
flagged and never shown on their own.

## Code

| Piece | Where |
| --- | --- |
| Algorithm, research rules, credibility, audit (pure TS, canonical) | `apps/web/src/lib/mood-indicator/core.ts` |
| Report validation, flags, crisis resources | `apps/web/src/lib/mood-indicator/report.ts` |
| Server copy (generated, do not edit) | `functions/mood-indicator-service/src/mood-core.js` ← `node scripts/build-mood-core.mjs` |
| Function (only writer) | `functions/mood-indicator-service/src/{main,service}.js` |
| UI | `components/mood-indicator-panel.tsx`, `components/mood-report-form.tsx`, `pages/foods-mood.tsx` (`/foods`, `/foods/:key`), `pages/admin-mood-moderation.tsx` (`/admin/mood-moderation`) |
| Label dry-run | `scripts/mood-research/ingest-label-psychiatric.mjs` |
| Schema proposal | `scripts/provision-mood-indicator-tables.mjs` (prints the plan; `--apply --owner-approved` only after approval) |
| EXAMPLE data (tests only) | `apps/web/src/lib/mood-indicator/fixtures/example-data.ts` |

Tests: `pnpm run test:mood`.

## Layer 1: research

Allowed sources only: FDA label / DailyMed, EMA SmPC, PubMed studies and Cochrane reviews (PMID required),
and for foods EFSA, NIH ODS and FDA food–drug guidance. USDA FoodData Central is accepted for composition
only and never counts as a mood claim. Blogs, forums and social media are refused. The citation URL host
must match the source type, and **a claim counts only after a human reviewer sets `reviewed_by`**.

Scale 0–5. A label claim maps its stated frequency band (CIOMS) to a number: very common 4, common 3,
uncommon 2, rare 1, very rare 0.5. A label that lists the effect without a frequency is "evidence exists,
no number". Studies carry a reviewer-assigned `effect_score`. Claims are weighted by design
(systematic review / meta-analysis 3, label / RCT / authority opinion 2, cohort / case-control 1, case
series 0.5).

Research confidence: **high** = a scored systematic review / meta-analysis, or a scored label band plus at
least one RCT; **medium** = a scored label band or at least two RCTs; **low** = anything else; **no data** =
no acceptable claim, and the UI says "No verified research data". Nothing is ever invented.

Food–medicine interactions (for example tyramine with MAOIs, caffeine and sleep, grapefruit with some
drugs) are claims with `interaction_with` set. They are listed with citations on both pages and are never
scored as the food's own effect. They are only added where a label or authority states them.

## Layer 2: community reports

Signed-in users only, through the function (no client writes). Self-attestation checkbox, dose and
duration required, age band (not date of birth), sex optional ("prefer not to say" default). E-mails,
phone numbers and links are stripped from free text. Anonymous sessions are refused, with a cap of 10
reports per account per 24 hours. Food keys must be on the fixed food list. One report per user per subject per 30 days,
enforced server-side by a query **and** a deterministic row id per 30-day bucket (concurrent duplicates
collide). Every report starts `pending`. Only reviewers can read the row: the Management team and accounts
labelled `admin`. The reporter sees their own reports through the function's `my_reports` action, which
returns safe fields only and never flags, priority, reviewer id or notes.

Flags only order the queue (everything is reviewed): all five scores at 5, a mood more than 3 points from
research, dose-change advice (EN/AR), and self-harm language (EN/AR). Arabic is matched after removing
diacritics and unifying hamza, alef maqsura and taa marbuta, and both masculine and feminine forms count. Self-harm makes the report
**urgent** and immediately shows the reporter crisis resources: Egypt mental health hotline 16328
(Ministry of Health, 24h), ambulance 123, police 122, and findahelpline.com outside Egypt.

**Self-harm escalation (reviewers):** open urgent items first. We cannot contact emergency services for a
user and must not promise to. Approve or reject the report on its content as usual; never publish the
text. If a reviewer believes there is immediate danger and the user has shared contact details through
another channel, follow the team's safeguarding process.

## Layer 3: `calculateFinalScore(subjectKey, mood, { claims, reports, now })`

```
W_research = 0.80 high | 0.55 medium | 0.30 low | 0 no data (or no numeric research score)
for each APPROVED report from a non-banned reporter:
    recency  = 0.8 if older than 2 years else 1
    weight   = recency × credibility/100
community_avg   = weighted mean of the scores
consistency     = 1 − weighted_std / 2.5           (2.5 = max std on 0–5)
volume          = Σ recency;  ÷ 3 if research is high and |community_avg − research| > 1.5
volume_factor   = min(1, log10(volume) / 2)        (10 → 0.5, 100 → 1.0)
mean_credibility= Σ weight / Σ recency
W_community     = (1 − W_research) × consistency × volume_factor × mean_credibility
final           = (research × W_research + community_avg × W_community) / (W_research + W_community)
confidence      = (W_research + W_community) × 100
gate: < 65 no number · 65–84 "Moderate confidence · based on X sources + Y reports" · ≥ 85 "High confidence"
divergence_alert (reviewers): |mean of approved + hidden-outlier scores − research| > 2, with ≥ 10 reports
```

Changes from the original prompt, and why:

1. One 0–5 scale for research and community (the prompt mixed 0–100 and 0–5).
2. High research weight is 0.80, so strong research alone reaches "Moderate" (the prompt capped it at 70).
3. **Credibility is never lowered for disagreeing with the current score.** Rare, real adverse reactions
   disagree with the consensus by definition, and pharmacovigilance exists to catch them. Credibility moves
   only on moderation: first approval +5, rejection −2, outlier 0, confirmed spam/fake → 0 and banned.
   Re-deciding a report does not move credibility again.
4. No extra "agreement boost": disagreeing with high research already needs 3× the volume.
5. Outliers are hidden from the score, never deleted, and feed the divergence alert.
6. New reporters start at 50, so community-only data cannot pass the gate until reviewers have approved
   enough of those reporters' reports.
7. Community reports carry weight, and the public community number appears, only from 10 reviewed reports.
   That way nobody's single answer can be seen or backed out of the final score.

Every change of final score, confidence or badge writes a `mood_score_audit` row with its reason
(`research_update`, `moderation`, `credibility_change`, `new_reports`, `recompute`), actor and note.

## Research review workflow

1. `node --experimental-strip-types scripts/mood-research/ingest-label-psychiatric.mjs --limit 100 --out /tmp/dry.json`
   (top ingredients from the local static catalog, openFDA labels, no Appwrite reads or writes).
2. A pharmacist checks each candidate against the linked DailyMed label, sets the frequency band from the
   label's own table or text, and fills `reviewed_by`. Unreviewed candidates are never imported.
3. Reviewed rows go into `mood_research_claims`. Then `recompute` for that subject (reviewer action), which
   writes the five `mood_scores` rows and audit entries.

The dry-run never sets a band from flattened label tables. It marks those `not_stated` with a hint for the
reviewer.

## Reviewing label candidates (pharmacist workflow)

The label dry-run (`pnpm run mood:research:dry`) finds mood and food-interaction mentions in DailyMed/openFDA labels. They are
**unreviewed candidates**: no score, no frequency, `reviewed_by` empty, so they never count.

1. `pnpm run mood:review:rows -- --in <dry-run.json> --out review-rows.json` turns the dry-run into reviewer rows (ids `M###` for mood
   candidates, `F##` for food–drug interactions; a content hash per row). Build the spreadsheet from that file.
2. The reviewer sets **Decision** (Approve / Reject / Edit) per row. For mood rows the frequency band cell starts empty and is filled only
   from the label table (a note saying where is required). For food rows the reviewer picks the one mood the interaction is relevant to.
3. Export each tab as CSV, then dry-run the import (default; touches nothing):
   `pnpm run mood:review:import -- --csv mood.csv --csv food.csv --reviewer-id <appwrite user id> --rows review-rows.json`
   (`--rows` is the file from step 1; with it, each Approve row must also exist in the export with the same hash).
   Only **Approve** rows are prepared; Reject / Edit / blank are counted and skipped. A row whose subject, excerpt, link, section or title
   changed after export is refused, as is a column deleted or renamed in any tab and two approved rows for the same claim; every claim must pass `claimProblem()` (allowed source, https link on the source's own host,
   reviewer set). Any invalid Approve row ⇒ exit 2 and nothing is written. The plan is written to `artifacts/mood-research/`.
4. Writing to `mood_research_claims` needs the owner's explicit approval: `APPWRITE_API_KEY=… pnpm run mood:review:import -- … --apply --owner-approved`.
   Row ids are deterministic (`mc_<hash>`), so a re-run skips rows that exist. Scores are never set by the import.

Tests use labeled EXAMPLE fixtures only (`scripts/tests/fixtures/mood-review-example-dryrun.json`).
