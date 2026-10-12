# Play Console — Data safety draft (Medicine Support Hub)

Confirm against live Appwrite collections before submitting. The app now includes an optional prescription (Rx) feature: signed-in patients upload prescriptions and send orders to a pharmacy. Prescription data is personal health data and must be declared (see below). Storage: Appwrite Cloud, Frankfurt (EU).

## Overview answers (typical)

| Question | Suggested answer | Notes |
|---|---|---|
| Does your app collect or share user-provided data? | **Yes** | Accounts, claims, optional contact fields |
| Is all user data encrypted in transit? | **Yes** | HTTPS to Appwrite / medicinesupport.app |
| Can users request deletion? | **Yes** | In-app "Delete my account" and https://medicinesupport.app/account-deletion (no sign-in needed); email minasamitawfiksaad@gmail.com |
| Do you follow Google Play Families Policy? | **No** (not primarily for children) | Target 18+ if industry/commerce flows |

## Data types (collect / share / purpose)

Mark **Collected** only if the Android/web app actually gathers it. Adjust if you strip auth from the first Play build.

| Data type | Collected? | Shared? | Purpose | Ephemeral? |
|---|---|---|---|---|
| Name | Yes (account / claim) | No (unless support) | App functionality | No |
| Email | Yes | No | Account | No |
| Phone | Maybe (profile / claim) | No | App functionality | No |
| User IDs (Appwrite) | Yes | No | App functionality | No |
| Approximate location | No (unless you add maps GPS) | — | — | — |
| Precise location | No | — | — | — |
| Photos | **Yes** (prescription photo, optional) | No* | App functionality | No |
| Files / docs | Maybe (CSV / donations; order-chat attachments) | No* | App functionality | No |
| Other in-app messages | **Yes** (order chat with the pharmacy, optional) | No* | App functionality | No |
| App interactions / crash logs | Optional analytics | Check vendor | Analytics / stability | — |
| Device IDs | Usually via SDKs | Check Appwrite / push | App functionality | No |
| Health and fitness → **Health info** | **Yes** (prescriptions: medicines, doses, frequency, duration; optional feature) | No* | App functionality | No |

**Health info must be declared.** The app stores personal prescriptions (`prescriptions`, `prescription_items`, `orders`, `order_messages` collections and the `prescription-images` bucket on Appwrite Frankfurt), so “Health and fitness → Health info” is **Collected: Yes**, **Optional** (users can use the catalog without uploading), purpose **App functionality**. Do not use the old “avoid claiming Health info” advice.

\*Shared: Play does not count transfers to service providers (Appwrite, processing on our behalf) or user-initiated transfers (the patient sends an order to the pharmacy they chose) as “sharing”. If you prefer the conservative option, declare Health info / Photos / Messages as **Shared → App functionality** instead. Pharmacist review of the AI reading is opt-in (unticked checkbox on the upload screen); reviewers are a verified-pharmacist team acting for the service.

Prescription data is never used for advertising; Android ads (AdMob, RevenueCat) run only on /about and /manifesto (`apps/web/src/lib/ad-placement.ts`).

## Security practices

- [x] Data encrypted in transit (TLS)
- [x] Users can request deletion (privacy policy §3b/§5 and /account-deletion)
- [ ] Independent security review: No (unless you have one)

## Review before submit

1. Re-read https://medicinesupport.app/privacy vs this table
2. List every SDK in the Android app (Appwrite, Capacitor plugins, ML Kit barcode, etc.)
3. If the first Play build is browse-only without login, mark account fields as not collected for that version
