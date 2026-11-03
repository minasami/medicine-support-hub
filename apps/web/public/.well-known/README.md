# App Links / Universal Links

- `assetlinks.json` — Android App Links for `com.medicinesupporthub.app`
  - SHA-256 is the **upload keystore** fingerprint from `/workspace/play-signing/KEYSTORE_INFO.txt`.
  - If Play App Signing is enabled, also add the **App signing key certificate** SHA-256 from Play Console → App integrity.
- `apple-app-site-association` — iOS stub; replace `TEAMID` with the Apple Developer Team ID before enabling Associated Domains.

Serve both at `https://medicinesupport.app/.well-known/` without redirects (Appwrite Sites / static hosting).

## /careers-ai App Link (PR: careers deep link + alerts)

- AndroidManifest now also claims `https://medicinesupport.app/careers-ai` (autoVerify filter).
- **TODO (placeholder, not in JSON):** add the Play Console → Setup → App integrity → **App signing key certificate SHA-256**
  as a second entry in `sha256_cert_fingerprints`. Only the upload key is listed today, so builds installed from Play
  (re-signed by Google) will NOT verify App Links until it is added. Verify with:
  `adb shell pm get-app-links com.medicinesupporthub.app`.
