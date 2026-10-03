# Android advertising rollout

Status: implementation draft; not released, not device-validated. Account verification
and Google Play store linking remain pending. AdSense website review is separate.

## Existing AdMob configuration

- Google account: octoberservice1@gmail.com
- Android application: com.medicinesupporthub.app
- App ID: ca-app-pub-1322819973511136~2685304780
- Banner: ca-app-pub-1322819973511136/5143947165
- AdMob app currently has no store link. Link the existing entry after production
  publishing; do not create a duplicate.

## Build and test

Ads are OFF by default, including release builds. No new npm plugin is needed:
a local Capacitor Android plugin uses Mobile Ads 24.9.0 (retains Android API 23)
and UMP 4.0.0. Reassess SDK support before release; do not blindly upgrade to
25.x, which raises the minimum Android API level.

After installing workspace dependencies and building the web app:

    pnpm exec cap sync android
    cd android
    ./gradlew assembleDebug -PmshAdsMode=test

Test mode uses Google's sample app and banner IDs, never the live unit. Production
builds remain off unless explicitly built with -PmshAdsMode=live.
Do not use live ads for developer testing.

Only /about and /manifesto without query strings or fragments qualify. Native
space is reserved below the WebView so ads do not cover navigation. UMP runs on
the first eligible page each launch; ads wait for a successful consent flow and
canRequestAds(). Consent errors suppress ads for the launch. Privacy options
remain available in the app footer when UMP requires them.

Requests are non-personalized with a G content rating. The bridge never sends
medicine searches, URLs, patient information, account IDs, or keywords.
Non-personalized does not mean zero SDK data collection.

## Required validation before enabling live mode

- Configure and publish the appropriate UMP messages in AdMob Privacy & messaging
  for the real app ID; verify consent in EEA, outside EEA, decline, and withdrawal.
- Use a registered test device for UMP geography tests; do not ship forced geography.
- Verify test banner loading, empty inventory, offline consent errors, route changes
  while loading, background/resume, activity recreation, rotation, RTL, small
  screens, navigation and system-inset spacing.
- Verify private routes show no banner after visiting an eligible public page.
- Verify the off build makes no ad requests; inspect merged manifest and SDK
  initialization behavior with a device network trace.
- Obtain green Android compilation/startup checks and an actual device test result.
- Account approval, app review and app-ads.txt must be resolved. Publish app-ads.txt
  at the developer website origin advertised by the Play listing, using the exact
  seller record from AdMob. Existing ads.txt is not a substitute for app-ads.txt.
- Confirm intended age audience in Play and AdMob. This implementation does not
  implement a child audience flow; resolve audience settings before release.
- No paid ad-free product is connected yet. Connect verified entitlements before
  selling an ad-free promise.

## Production release preparation

Review the final SDK data-disclosure documentation and actual app behavior before
editing Play Data safety, Ads/Advertising ID declarations, target audience and
privacy policy. The presence of a disabled SDK still requires reviewing its data
behavior; do not blindly declare no collection.

Draft release notes after testing:
EN: Adds optional advertising on general information pages and ad privacy choices.
AR: إضافة إعلانات على صفحات المعلومات العامة وخيارات خصوصية الإعلانات.

Use a new version code after checking the highest uploaded Play artifact. First
validate an internal test build, then prepare a production release for review.
Do not merge this PR merely to obtain a build: the existing main-branch Android
workflow automatically uploads to internal and closed tracks when Android files
change. No production rollout or Play declaration was performed by this PR.

Sources:
- https://developers.google.com/admob/android/quick-start
- https://developers.google.com/admob/android/privacy
- https://developers.google.com/admob/android/rel-notes
- https://capacitorjs.com/docs/v6/plugins/android

## RevenueCat Ads (not subscriptions)
RevenueCat SDK and AdMob adapter 10.19.0 track banner events with
loadAndTrackAd, preserving existing lifecycle listeners. The fixed placement is
public_info_banner. The public Android SDK key for app0ef76f4ba8 is configured
in build.gradle, so test builds exercise the adapter. It is a public client
identifier, not a secret. Override with -PmshRevenueCatAndroidKey=goog_... when
using a separate RevenueCat test project. Never use a secret, Web Billing or
Test Store key. An explicitly empty key exercises AdMob only in test mode;
live builds fail without a key. Test telemetry in the production project must
be identified as test activity and must not be interpreted as earned revenue.

RevenueCat initializes after the UMP consent gate with anonymous SDK identity,
automatic device identifier collection disabled and automatic purchase messages
disabled. No subscriptions, paywall, emails, patient attributes or searches are
added. Review this additional telemetry in privacy and Play Data safety disclosures.

Dashboard verified October 3, 2026: Google Play app app0ef76f4ba8 created for
com.medicinesupporthub.app, public SDK key connected, Ads beta dashboard available,
and Charts v3 enabled. Still pending: AdMob impression-level ad revenue enabled
and a verified test impression/paid event in RevenueCat. Linking AdMob
to RevenueCat for readable unit names is optional and requires OAuth authorization.
Do not claim end-to-end integration is validated before observing these events.

Android CI exposed Kotlin 2.1 metadata with a 1.9 compiler. The build now uses
Kotlin 2.1.20, AGP 8.9.1 and Gradle 8.11.1; native compilation must be rerun.
Sources:
https://github.com/RevenueCat/purchases-android/blob/10.19.0/feature/admob/src/main/kotlin/com/revenuecat/purchases/admob/AdViewExtensions.kt
https://www.revenuecat.com/docs/ad-monetization/admob
