# Olympus Android · 0.0.5 alpha

The Olympus Android alpha prioritizes native tools while keeping explicit access to the complete hosted interface. Local and cloud libraries appear side by side; selecting and inspecting a local folder does not require a workspace login. Enter the HTTPS URL of your own deployment on first launch. No account, host credential, or service secret is bundled in the APK.

| Entry | Implementation |
| --- | --- |
| Local library and Shaft | Android Storage Access Framework, on-device artist organization and Drive comparison |
| Google Drive | Native browsing with folder cards and file thumbnails, views, search, upload, download and rename |
| Drive catalog | Native thumbnail grid of every image, over the full Drive connection that exists once the Google account is linked |
| Íris | Native gallery reading, selection, save to the device or to the artist folder in Drive, identification; artist comparison starting from the artists in the Shaft folders (what the source has against Drive and phone, offering only what is missing); Pixiv × Danbooru duplicates in Drive without reading the phone; followed Danbooru tags, ZIP download and wallpaper packs. No Íris feature opens the web page |
| Language | Double tap on an empty part of a screen switches Portuguese and English; notifications and web pages stay as they are |
| Arca | Native vault: the same PBKDF2 and AES-256-GCM format as the web, encrypted and decrypted on the device |
| Cloud (Nuvem) | Native folders, search, upload, download and removal through the workspace connector |
| MCP connections | Native list per assistant and device, with local names and revocation; authorization starts in the browser |
| MEGA | Native shared-link reader |
| Scrinium, Telegram | Open the official Obsidian and Telegram apps (store page when absent) |
| Telegram reconstruction | Native follow-up of the copy the reader runs: progress, pause, check and resume, cancel, publish a repaired version and cancel a destination check. Preparing and authorizing a new letter is still hosted |
| Upload queue, full workspace | Hosted |

The Drive catalog does not change what MCP assistants can read: Hyperion's full-Drive reading for assistants still needs its own approval and read-only credentials. The Arca on Android requires the workspace's persistent Drive connection; a cookie-only web connection is not visible to the app.

Hosted routes and native service sign-in use the same default Android browser via an HTTPS web intent, not Custom Tabs, a WebView or an injected JavaScript bridge. This preserves the deployed React/TypeScript interface, browser file selection, OAuth and Cloudflare Access policies. The native and browser sessions are separate. Native Access login requires Managed OAuth, PKCE redirect registration and the configured server features described in [the full Drive guide](android-full-drive.md).

For standalone Olympus, enter its HTTPS origin or a URL under /olympus. Older RHEA routes under /rhea may be entered explicitly; for a Private mirror whose API prefix is /api/relay, select **Espelho Private (API Relay)**. Feature availability (including Scrinium) depends on the actual mirror version and enabled services. No new backend privileges are granted.

Each module has its own palette taken from its logo and an animated mark drawn on device. Window transitions, cascading cards and the Arca padlock respect Android's animation settings. Local file selection reports the granted scope, saved shortcuts or temporary access, and ongoing reading. The illustration organizer verifies persisted read/write access before reading, shows scan phases, and offers optional progress notifications without making them a prerequisite for local storage.

## Build and verification

Use JDK 21 and Android SDK 35, Build Tools 35.0.0:

```sh
cd apps/android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

The Android CI workflow verifies the APK signature and manifest, exports `olympus-alpha-v0.0.5.apk` and records SHA-256. Android 8.0/API 26 or later is required. The application ID and OAuth callback scheme are preserved for compatibility. Pull request builds use version code 9; published builds use 1000 plus the workflow run number.

The CI APK is a **debug-signed distribution candidate for alpha testing**, not a Play Store or production-signed release. Debug signing keys may differ across machines/runs; do not uninstall an older build without first preserving its local data. Use a stable owner-controlled signing key before future public upgrades.

## Acceptance checklist

- Install and open on a physical or emulated Android device; verify branding and tap targets.
- Configure a deployed workspace, log in through the browser, and open each hosted module directly.
- With a dedicated test account, verify upload/download, MEGA shared browsing, Íris scan, save, Drive send, artist list, Pixiv × Danbooru, followed tags, ZIP and wallpaper packs, Cloud upload/download, Arca create/unlock across web and Android, catalog thumbnails, and MCP grant/revocation.
- Exercise native local file share and illustration organization using copied test files in arbitrary granted folders (internal or SD card), including rename-only, preview, pause/resume, and the legacy Pictures/ShaftImages layout. Verify return from native OAuth with a configured Access provider.
- Verify the Scrinium companion and Scriptorium against the actual host.
- Do not claim production acceptance based on compilation alone. Backend services and real credentials are intentionally not part of the public build.

## In-app updates

Changes under `apps/android` on `main` are built and published to the `android-latest` pre-release by
`.github/workflows/android-latest.yml`. The app's home screen then shows an update button; Android asks
for confirmation before installing. The workflow needs the `ANDROID_KEYSTORE_B64` repository secret: a
base64 debug keystore (alias `androiddebugkey`, passwords `android`) that never changes. An install
signed with another key cannot be updated in place. Do not uninstall it; preserve and verify its data
and recover the original signing key before deciding on a migration. Web screens and APIs update without a new build.

Provision an existing owner-controlled key with `tools/android-signing.sh` (on your own computer or in a
Codespace, after authenticating `gh`). The script refuses to create or replace a key; initial key
creation and any signing-identity migration are separate owner decisions. Then run **Publish Android update** from the Actions tab. The same workflow publishes
the versioned `v<versionName>` pre-release the first time it sees a new version. Install that build;
pull request artifacts are signed with a throwaway key and cannot update it.
