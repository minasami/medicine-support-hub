# Recovery plan: finish Rx data isolation (post-#266)

**Status:** plan only — no production writes until owner approves dry-run.
**Project:** `6a54ac3a00272c02d6e0` · DB `medicine_support_hub`
**As-of inventory:** 2026-10-05 (Cairo)

## Verified production state

### Collection permissions (already applied Oct 4 ~14:32 Cairo / 11:32 UTC)
All of `prescriptions`, `prescription_items`, `orders`, `order_quotes`,
`order_messages`, `user_profiles`, `annotations` are `documentSecurity=true`
with collection-level `create("users")` only. Rollback = restore
`read/create/update/delete("users")`.

### Pharmacies → expected teams

| pharmacy `$id` | name | expected team | live team? | members |
|---|---|---|---|---|
| `6aa69fd7000f29aebc40` | Demo Nile Pharmacy | `pharmacy_6aa69fd7000f29aebc40` | yes | 2 (`synth_pharm_a`, `synth_pharm_b`) |
| `6aa69fd7002fba82c6dd` | Demo Maadi Care Pharmacy | `pharmacy_6aa69fd7002fba82c6dd` | **missing** | — |
| `6aa69fd7003c7f760e8c` | Demo Alexandria Rx | `pharmacy_6aa69fd7003c7f760e8c` | **missing** | — |

### Other teams (do not match `pharmacy_<id>`)
| team `$id` | name | members | notes |
|---|---|---|---|
| `team_org_soulpharma` | Soul Pharma | 1 (`6a6306760014d22851d8`) | legacy org team |
| `team_Med_Care` | Med Care | 1 (same user) | legacy org team |
| `synth_team_pharm_a` / `synth_team_pharm_b` | Synthetic Pharmacy A/B | 1 each | synthetic; staff already on Nile pharmacy team |
| `verified_pharmacists` | Verified Pharmacists | 2 (synth_pharm_a/b) | reviewer team ✓ |
| `6a69695400002dade84d` | Medicine Support Hub Management | 1 | platform |

Legacy teams have **no** matching `pharmacies` row. Mapping is owner-supplied
(see `scripts/rx-team-recovery.mjs --map legacy.json`). Default map is empty;
Soul Pharma / Med Care stay untouched until an owner maps them to a pharmacy id.

### Document permission sample (counts / IDs only — no PHI)

| collection | total | empty `$permissions` | has owner `user:` | notes |
|---|---:|---:|---:|---|
| prescriptions | 8 | 5 | 3 | empty-perm docs also have empty `user_id` (orphans) |
| prescription_items | 9 | 5 | 4 | orphans tied to empty-owner prescriptions |
| orders | 1 | 0 | 1 | already has `team:pharmacy_6aa69fd7000f29aebc40` |
| order_quotes | 2 | 0 | 2 | same team |
| order_messages | 3 | 0 | 3 | same team |
| annotations | 8 | 0 | 3 | 5 reviewer-only (no owner; empty `user_id`) |
| user_profiles | 0 | 0 | 0 | — |

Empty-permission IDs (admin-only after create-only collection change):
- prescriptions: `6ab63b50001289c2466e`, `6ab63b7d003d2e2d77c7`, `6ab63b89000b7a8bd014`, `6ab63bc00030622699e3`, `6ab63c0f00015bd023e6`
- prescription_items: `6ab63b50002c93e59070`, `6ab63b7e002a423fa6a0`, `6ab63b890015fe408f56`, `6ab63bc1001dcd36d91b`, `6ab63c0f001947aa0f49`

### Function scopes (live vs `appwrite.json`)

| function | live `scopes` | appwrite.json scopes | uses `APPWRITE_API_KEY` var? | needs `teams.read` |
|---|---|---|---|---|
| `rx-order-service` | documents.read/write, files.read, **teams.read** | same | no (dynamic key) | yes ✓ |
| `pharmacy-update-quote` | **[]** | docs + **teams.read** + messages/targets | yes (secret) | yes — key must include teams.read |
| `submit-annotation` | **[]** | docs + **teams.read** | yes (secret) | yes — key must include teams.read |
| `ocr-prescription-parser` | **[]** | docs + files (no teams.read) | yes (secret) | not for membership checks today |

Gap: three functions rely on secret API keys with unknown teams.read; live
dynamic scopes are empty so Appwrite Function API keys would also lack it.

## Recovery work (this PR)

A. **`scripts/rx-team-recovery.mjs`** (dry-run default): inventory pharmacies ↔
   teams; plan create of missing `pharmacy_<id>` teams; optional legacy map
   (`--map`); optional membership copy; **no writes without
   `--apply --confirm-project`**.

B. **Docs + appwrite.json**: document required API-key / function scopes
   (`teams.read` for quote + annotation + order service). Align
   `ocr-prescription-parser` comment; keep scopes as in #266 for the three that
   call `teams.isMember`.

C. **Web client**: `execRx` maps 403 team/membership errors to a clear message;
   quote editor / chat / annotation vote already surface `error` — keep
   graceful (no crash, no retry loop). Capacitor Android loads the same web
   bundle, so this covers 1.0.47 without a Play rebuild (`[skip play]`).

D. **1.0.47 compatibility**: Closed-testing 1.0.47 already includes web from
   main after #266 when served remotely; if a build bundles pre-#266 assets,
   client-side order/quote writes fail under create-only collections — show the
   mapped error instead of a blank failure. No Android native change required.

E. **Existing `rx-data-isolation-migration.mjs`**: still dry-run by default;
   remaining doc updates are the 5+5 orphan prescriptions/items (no owner →
   stay admin-only) and any drift. Collection permission changes are already
   applied (plan will report none).

## Apply steps (owner approval required — NOT run by this PR)

1. Create missing pharmacy teams + optional legacy memberships:
   `APPWRITE_API_KEY=... node scripts/rx-team-recovery.mjs --apply --confirm-project 6a54ac3a00272c02d6e0`
2. Ensure API keys (or function scopes) for `pharmacy-update-quote`,
   `submit-annotation`, `rx-order-service` include `teams.read` (and document
   scopes already listed in `appwrite.json`). Re-deploy or update keys in Console.
3. Optional remaining doc perms:
   `APPWRITE_API_KEY=... node scripts/rx-data-isolation-migration.mjs --apply --confirm-project 6a54ac3a00272c02d6e0`
4. Assign real pharmacy staff to each `pharmacy_<id>` and reviewers to
   `verified_pharmacists`.

## Out of scope / non-goals
- No production Appwrite writes from CI or this agent without explicit approval.
- Do not delete legacy teams.
- Do not dump patient PHI into reports.

## Codex review note (2026-10-05)
Confirmed: post-#266 access is `pharmacy_<pharmacyId>` membership. Risk of `--apply`: creates empty teams so staff still cannot quote/chat until memberships are added — create teams and add staff in the same approved window.
