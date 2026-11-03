# App Links / Universal Links

- `assetlinks.json` — Android App Links for `com.medicinesupporthub.app`
  - Fingerprints: the **upload key** (`5E:13:…:1D:7C`, local/sideloaded builds) and the
    **Play App Signing key** (`75:77:…:A4:EB`, builds installed from Google Play; from Play Console → App integrity).
- `apple-app-site-association` — iOS stub; replace `TEAMID` with the Apple Developer Team ID before enabling Associated Domains.

Serve both at `https://medicinesupport.app/.well-known/` without redirects (Appwrite Sites / static hosting).

## /careers-ai App Link (PR: careers deep link + alerts)

- AndroidManifest now also claims `https://medicinesupport.app/careers-ai` (autoVerify filter).
- Play-installed builds verify against the Play App Signing key above. Verify with:
  `adb shell pm get-app-links com.medicinesupporthub.app`.
