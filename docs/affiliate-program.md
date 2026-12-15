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
  first-party cookie; the code can also be typed into the signup form.
- **Supplier**: the code binds to the supplier company when the company is created or claimed. The window
  from click to claim is 90 days. The binding is exclusive and lasts 12 months of that supplier's orders.
- **Employer**: the code binds to the employer when it signs up or posts its first job. The window is 180
  days, because hiring takes longer. One affiliate per employer; each confirmed hire inside 12 months is paid.
- **First valid claim wins.** A second claim on the same company is stored as a conflict and does not pay.
  The owner resolves it on the admin screen, and the resolution is audited.
- **Existing customers are not referable.** A supplier whose first order, or an employer whose first posting,
  predates the attribution is rejected automatically. Nothing that already happened is paid for.
- A referral that never produces a collected commission expires at the end of its window and pays nothing.

## Payout

- **Earned** means the platform collected the money. Commission is recorded on the transaction, but a
  referral earns only when the owner records that the commission was actually received
  (`affiliate_collections`). Invoiced is not collected.
- **Hold**: 30 days after collection, for cancellations and refunds. After the hold the amount becomes
  payable.
- **Minimum payout**: 500 EGP. Below it the balance carries over.
- **Paid** by bank transfer, InstaPay or a wallet, recorded on the admin screen with amount, method and
  reference. A payout is an audited row, never a silent edit. An affiliate's balance is the sum of its
  ledger rows and can always be rebuilt from them.
- **Reversal**: if the order behind an accrual is cancelled or refunded before payout, the accrual is
  reversed. If it is refunded after payout, the amount is deducted from the next payout, never clawed back
  from a bank account.
- A payout above 10,000 EGP in a month, or an affiliate with more than 3 referrals in a month, is flagged
  for review before paying.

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
- Screens: `/affiliate` (an affiliate's own code, referrals, earnings, payouts) and `/admin/affiliates`
  (the owner's: who the affiliates are, what each has earned, the rates, and one switch to pause the
  program).
