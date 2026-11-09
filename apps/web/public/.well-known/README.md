# App Links / Universal Links

- `assetlinks.json` — Android App Links for `com.medicinesupporthub.app`
  - Fingerprints: the **upload key** (`5E:13:…:1D:7C`, local/sideloaded builds) and the
    **Play App Signing key** (`75:77:…:A4:EB`, builds installed from Google Play; from Play Console → App integrity).
- `apple-app-site-association` — not stored in this folder. The web build writes it only when `APPLE_TEAM_ID` is a real 10-character Apple Team ID. `TEAMID` and any other placeholder are omitted, so they never ship. Dev, preview, and the Vercel route serve it with `Content-Type: application/json`.

Serve `assetlinks.json` at `https://medicinesupport.app/.well-known/` without redirects (Appwrite Sites / static hosting). When the Apple file is published, serve that path the same way with `Content-Type: application/json`.

## /careers-ai App Link (PR: careers deep link + alerts)

- AndroidManifest now also claims `https://medicinesupport.app/careers-ai` (autoVerify filter).
- Play-installed builds verify against the Play App Signing key above. Verify with:
  `adb shell pm get-app-links com.medicinesupporthub.app`.
