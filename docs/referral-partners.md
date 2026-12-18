# Referral partners

One registry holds every partner we have a referral link for:
[`apps/web/src/lib/careers/referral-partners.ts`](../apps/web/src/lib/careers/referral-partners.ts).
Adding a partner is one entry there, not a project.

## What each entry holds

| Field | What it is |
| --- | --- |
| `displayName` | How the partner is named on the page ("Mercor (medical experts)"). |
| `brand` | The bare brand used in generated copy ("Mercor"). |
| `programme` | `public_link` (we hold a link to hand out), `per_job_link` (the platform issues one per job, e.g. Turing), `none` (no referral programme, e.g. Outlier). |
| `platformUrl` | The platform's own page. Always linked, whatever the referral state. |
| `referralUrl` | Our referral link, or `null` when we hold none. Never invent one. |
| `extraLinks` | Other links on the same programme or account, each labelled (e.g. micro1's company-vetting board). `verifiedAt` covers them too. |
| `note` | Why a link or code changed, printed by `pnpm referral:check` so nobody restores an old one. |
| `verifiedAt` | ISO date the link last resolved. Earned by `pnpm referral:verify`, not by editing a date. |
| `verifiedStatus` / `verifiedNote` | The HTTP status that check returned, and how it was checked when a plain fetch cannot prove it (Mercor answers 403 to non-browser requests). |
| `payoutTerms` | The programme's payout terms in one line, EN and AR. |
| `disclaimer` | One honest line about what the referral does not mean, used on every surface. |
| `claimRules` | The partner's own constraints, each with the phrases copy must never contain. |
| `allowedHosts` | Hosts an official or referral URL may use (exact match; the page validates against this). |
| `sources` | The partner's pages the payout terms and claim rules come from. |

Partner `id`s are the `/careers-ai` program ids in `programs.ts`, which reads its
`referralUrl` and `allowedHosts` from the registry, so the two cannot drift.

## The three rules the registry enforces

1. **Stale links are visible, never silent.** A link older than
   `LINK_STALE_AFTER_DAYS` (90) is stale. The careers page prints the check date
   under each card and switches to an amber "may no longer work" notice with a
   link to the platform's own page. The copy builders refuse to publish a stale
   link at all, so a video description cannot ship a dead link.
2. **Every surface carries the commission disclosure.** `commissionDisclosure()`
   is the single wording, EN and AR. `lintCopy` fails copy that lacks it.
3. **Each partner's claim rules travel with it.** `claimViolations` flags the
   phrases a partner forbids (micro1: never present ourselves as its partner,
   agent or representative; all of them: never promise income, placement or a
   job; Begun: never claim it is available in Egypt). Negated uses are ignored,
   so the registry's own line "I am not a micro1 partner…" passes.

## Surfaces

| Surface | How it reads the registry |
| --- | --- |
| `/careers-ai` page | Imports `REFERRAL_PARTNERS` and `linkStatus`: renders the payout line, the link check date, and the stale notice. `programs.ts` takes each program's `referralUrl` and `allowedHosts` from the same entry. |
| Video descriptions and pinned comments | `pnpm referral:copy --partner micro1 --surface pinned_comment --lang ar` builds the text from the entry: link, disclosure, disclaimer. |
| Outreach email naming a partner | Same builder with `--surface outreach_email`. |
| Copy written by hand | `pnpm referral:lint-text --partner micro1 --file description.txt` before it goes anywhere. |

## Commands

```
pnpm referral:check        # registry integrity + every generated surface; no network; exit 1 on a stale link or a claim-rule break
pnpm referral:verify       # fetch every link and platform page; the step that earns a new verifiedAt
pnpm referral:copy --partner micro1 --surface video_description --lang ar
pnpm referral:lint-text --partner begun --file description.txt
pnpm test:careers          # includes referral-partners.test.ts
```

`referral:check` is the gate before publishing anything about a partner.
`referral:verify` is the only proof a link still resolves: when it comes back
clean, set `verifiedAt` to that day and record the status.

Mercor answers `403` to a plain fetch (bot protection), so its two short links
need a browser check: opening `t.mercor.com/ApSu3` and `t.mercor.com/WMfx9` in a
signed-in browser lands on `work.mercor.com` with the referral code intact.

## Adding a partner

1. Read the programme's own pages for the payout terms and its rules about what
   referrers may claim.
2. Add one entry: display name, platform page, our link, payout terms in one
   line (EN + AR), disclaimer, claim rules, allowed hosts, sources.
3. Run `pnpm referral:verify` and put today's date in `verifiedAt`.
4. Run `pnpm referral:check` and `pnpm test:careers`.
5. Add the program to `programs.ts` if the page should list it; the link fields
   come from the registry.

## Current partners (checked 2026-12-18)

| Partner | Programme | Link | Payout in one line |
| --- | --- | --- | --- |
| Mercor (medical experts) | public_link | `t.mercor.com/ApSu3` | 20% of the referred expert's earnings, capped at 4× their first hourly rate |
| Mercor (all roles) | public_link | `t.mercor.com/WMfx9` | same Mercor terms |
| micro1 | public_link | `refer.micro1.ai/…referralCode=7bc164c3…` (plus the company-vetting board in `extraLinks`) | flat amount per job posting (up to $3,000), after 10 approved hours |
| Begun | public_link | `app.begun.com/refer/hpddfqdpeiaj` | 20% of the first paid project's gross earnings |
| Turing | per_job_link | none public | reward shown on each job posting, after 10 working hours |
| Outlier | none | none | no referral programme; the page links Outlier's own site |

## Changed links

- **micro1, 2026-12-18**: the referral code moved from `143ae3d7-243c-4400-b5bd-13a47c68586f` to `7bc164c3-1d88-4522-8382-1c8d2eb8599f`. The old code still resolves and is still accepted, but it credits a micro1 account we cannot sign into, so nothing it earns can be collected. The current code belongs to the `ms@medicinesupport.app` referral account, and the company-vetting board uses it too. Do not restore the old code.
