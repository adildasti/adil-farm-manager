# Android web updates

Villicus uses the MIT-licensed Capawesome Capacitor Live Update plugin to download signed web bundles from this repository's GitHub Releases. The app verifies both the release manifest and downloaded bundle with the configured RSA public key, and refuses older bundles. It does not use Capawesome Cloud, install APKs, or require `REQUEST_INSTALL_PACKAGES`. A user can check, download, verify, and apply a web update from **Settings → App updates**. The app remains usable offline; checks are skipped while offline.

OTA bundles may contain only binary-compatible web assets (HTML, CSS, JavaScript, and data). Changes to Android code, Capacitor plugins, permissions, or other native capabilities still require a new APK. Do not use OTA to bypass Google Play or other distribution-policy review requirements.

## One-time setup

The app verifies each bundle with an RSA public key embedded in `capacitor.config.json`; the corresponding private key is used only by GitHub Actions. Never commit or share the private key.

1. Generate one RSA key pair using OpenSSL:

   ```sh
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out live-update-private.pem
   openssl pkey -in live-update-private.pem -pubout -out live-update-public.pem
   ```

2. Convert the PEM to a JSON-safe string:

   ```sh
   node -p "JSON.stringify(require('fs').readFileSync('live-update-public.pem','utf8'))"
   ```

   Copy the printed value, including its quotes, into `capacitor.config.json` at `plugins.LiveUpdate.publicKey`. This preserves the PEM line breaks as escaped `\n` sequences, which is required for valid JSON.

3. Store the private key as an Actions secret named `LIVE_UPDATE_SIGNING_KEY_BASE64`. On Windows PowerShell, encode the PEM file as one line with:

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes(".\live-update-private.pem")) | Set-Clipboard
   ```

   In GitHub, open **Settings → Secrets and variables → Actions → New repository secret**, name it `LIVE_UPDATE_SIGNING_KEY_BASE64`, and paste the clipboard value without quotes. The workflow also accepts the PEM private-key text directly if needed, but the one-line Base64 value is preferred. Delete the local private-key file after securely backing it up. Losing this key prevents future OTA bundles from being accepted; replacing it requires a new APK with a new public key.

4. Run `npm run cap:sync` after setting the public key, then configure the existing Android release-signing secrets before distributing an APK: `RELEASE_KEYSTORE_BASE64`, `RELEASE_KEYSTORE_PASSWORD`, `RELEASE_KEY_ALIAS`, and `RELEASE_KEY_PASSWORD`. Use the same keystore that signed the APK already on users' phones. A debug-signed APK cannot be updated in place by a different key; back up farm data before any required reinstall.

## Publishing and applying

After the public key and Actions secret are configured, each push to `main` builds a signed web bundle, publishes it as an immutable prerelease asset, and updates the `villicus-web-latest` release manifest. The workflow verifies that the private key matches the public key in the app configuration before publishing. Without the secret, it builds the web assets and explicitly skips publishing.

The APK that first adds this plugin (version `2.0.1`) must be installed before an existing installation can receive OTA bundles. Open **Settings → App updates → Check for updates**, download the signed bundle, then choose **Restart and apply**. An update is activated only after the user confirms; the plugin rolls back to the APK's bundled web app if the new bundle fails its startup-ready check.

Farm records remain in the app's local database and are not included in web bundles. Still, export a backup before updating. If a change adds or changes native functionality, increment `package.json`'s version, build a release APK, and distribute it with the same signing key.
