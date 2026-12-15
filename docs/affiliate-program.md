# Affiliate / referral program

A referral earns money only when it brings a paying supplier or a paying employer. Pharmacies use MedS Hub
free, so referring a pharmacy earns no cash: it is recognised, not paid.

Everything below is a proposal until the owner sets the numbers. The program ships **off**: no code is
attributed and no earning accrues until `program_enabled` is switched on with rates he has approved.

## What MedS Hub collects, and what a referral pays

| Referral | Who can refer | What MedS Hub collects | Affiliate gets | Cap | Duration |
| --- | --- | --- | --- | --- | --- |
| Supplier | any verified user, including a pharmacist | 2% of each order (supplier default rule) | **20% of the commission actually collected** | 5,000 EGP per referred supplier | 12 months of the supplier's orders |
| Supplier | another supplier | same | same 20% | same | same |
| Employer (Jobs) | anyone | 15% of the hired person's first month salary | **25% of the fee actually collected** | 1,000 EGP per hire | one-off per confirmed hire, hires within 12 months |
| Pharmacy | anyone | nothing (pharmacies are free) | nothing — recognition only | — | — |

Optional, default off: a 250 EGP activation bonus when a referred supplier's first collected order is at
least 2,000 EGP.

## The arithmetic

Supplier commission is 2% of the order. On a 10,000 EGP order MedS Hub records 200 EGP of commission.

| Affiliate share | Per 10,000 EGP order | Per 50,000 EGP order | Per 100,000 EGP/month for 12 months | MedS Hub keeps |
| --- | --- | --- | --- | --- |
| 10% | 20 EGP | 100 EGP | 2,400 EGP | 90% |
| 15% | 30 EGP | 150 EGP | 3,600 EGP | 85% |
| **20% (proposed)** | **40 EGP** | **200 EGP** | **4,800 EGP** | **80%** |
| 25% | 50 EGP | 250 EGP | 6,000 EGP (capped at 5,000) | 75% |

Employer fee is 15% of the first month's salary.

| Salary | Fee collected | Affiliate 20% | Affiliate 25% (proposed) | Affiliate 30% |
| --- | --- | --- | --- | --- |
| 8,000 EGP | 1,200 EGP | 240 EGP | 300 EGP | 360 EGP |
| 12,000 EGP | 1,800 EGP | 360 EGP | 450 EGP | 540 EGP |
| 20,000 EGP | 3,000 EGP | 600 EGP | 750 EGP | 900 EGP |

Worst case per referred supplier: 5,000 EGP, and it takes 25,000 EGP of collected commission (1.25M EGP of
orders) to get there. Worst case per hire: 1,000 EGP.

## Attribution

- Every affiliate gets a code and a link: `https://medicinesupport.app/r/<code>`. The link sets a 90-day
  first-party cookie and stores the code for 90 days; the code can also be typed into a signup form.
- **The referred company claims itself.** A supplier claim needs a verified representative of that supplier, a
  pharmacy claim a member of that pharmacy, an employer claim a confirmed member of that employer company. The
  owner can record a claim manually. Nobody can claim a company they do not act for.
- **Supplier**: the code binds to the supplier company when its representative claims it. The window from
  click to claim is 90 days. The binding is exclusive and lasts 12 months of that supplier's orders.
- **Employer**: the code binds to an employer company that already exists in the platform's employer records
  (`core.companies`), claimed by a confirmed member of it. The module reads core through two SECURITY DEFINER
  helpers (`core.company_exists`, `core.subject_is_member`, migration 006 in `infra/aws-core`); it never reads the
  core tables directly, and there is no free-text employer path. The window is 180 days, because hiring takes longer.
  One affiliate per employer; each confirmed hire inside 12 months is paid.
- **Self-referral is decided by the affiliate, not by whoever submits the claim.** If the affiliate is a
  representative, member or admin of the referred company, the claim is refused, and the same test runs again
  inside the payout before any money moves.
- **First valid claim wins.** A second claim on the same company is stored as a conflict and does not pay.
  The owner resolves it on the admin screen, and the resolution is audited.
- **Existing customers are not referable.** A supplier whose first order, or an employer whose first posting,
  predates the attribution is rejected automatically. Nothing that already happened is paid for.
- A referral that never produces a collected commission expires at the end of its window and pays nothing.

## Payout

- **Earned** means the platform collected the money. Commission is recorded on the transaction, but a
  referral earns only when the owner records that the commission was actually received
  (`affiliate_collections`). Invoiced is not collected. While the program switch is off, a collection is still
  recorded but nothing accrues: pausing stops the money, not just new attributions.
- **Hold**: 30 days after collection, for cancellations and refunds, counted from the later of the collection
  date and now, so a backdated collection can never be immediately payable. A collection cannot be dated in the
  future or before the order it came from.
- **Minimum payout**: 500 EGP, always. Below it the balance carries over; it is never paid in pieces.
- **Paid** by bank transfer, InstaPay or a wallet, recorded on the admin screen with amount, method and
  reference. A payout is an audited row, never a silent edit. An affiliate's balance is the sum of its
  ledger rows and can always be rebuilt from them.
- **Payment locks**: the payout locks the accruals it settles and updates them only if they are still unpaid,
  so two payments racing each other cannot spend the same money twice.
- **Reversal claws back**: if the order behind an accrual is cancelled or refunded before payout, the accrual
  is reversed. If it was already paid, a negative clawback row is written against that earning and nets off the
  next payout; the paid row stops counting as paid, so the balance reads as the debt it is. The
  owner can also void a referral that has already earned, with the same effect.
- A payout at or above 10,000 EGP, or an affiliate with more than 3 referrals in 30 days, is refused until an
  administrator ticks the override on the payout screen and types why; the reason lands in the audit row.

## Abuse

| Abuse | What stops it |
| --- | --- |
| Self-referral | An affiliate cannot refer a company they are a member, representative or admin of. Checked at attribution and again at payout. |
| A company registering itself through its own link | Same membership check, plus a match on the company's public email domain and the affiliate's account email. |
| Fake companies | Nothing is paid until real commission is collected; a supplier must be a verified supplier profile before its referral qualifies. |
| A referral that never pays | Accrual happens only on collection, and the referral expires with its window. |
| Duplicate claims | One live claim per company, enforced by a unique constraint; the rest become conflicts the owner decides. |
| Referred company that already existed | Rejected automatically (first transaction before attribution). |
| Runaway cost | Per-supplier and per-hire caps, the program switch, and the review threshold above. |

## The build

- Migration `018-affiliate-program.sql`: `affiliate_settings` (one row: switch, rates, windows, caps, hold,
  minimum, review threshold), `affiliate_partners`, `affiliate_referrals`, `affiliate_collections`,
  `affiliate_earnings` (the ledger), `affiliate_payouts`, `affiliate_audit`. Writes go through
  `app.affiliate_*` functions; RLS lets an affiliate read only its own rows and an admin read all.
- The commission engine is untouched. The affiliate module reads `supplier_orders.commission_egp` as
  recorded by the existing trigger; it never recomputes a rate.
- API: `/v2/affiliate/me`, `/v2/affiliate/join`, `/v2/affiliate/attribute`, and the admin routes
  `/v2/admin/affiliates`, `/v2/admin/affiliates/program`, `/v2/admin/affiliates/{partnerId}`,
  `/v2/admin/affiliates/collections`, `/v2/admin/affiliates/{partnerId}/payouts`,
  `/v2/admin/affiliates/referrals/{referralId}`.
- `/r/:code` is the shared link: it stores the code for 90 days and points the visitor at the supplier
  registration and the employer page. It attributes nothing by itself.
- Screens: `/affiliate` (an affiliate's own code, referrals, earnings, payouts) and `/admin/affiliates`
  (the owner's: who the affiliates are, what each has earned, the rates, and one switch to pause the
  program).
