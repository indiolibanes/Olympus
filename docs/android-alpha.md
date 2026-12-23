# Olympus Android · 0.0.1 alpha

The first Olympus-branded Android alpha combines the existing native tools with direct access to the complete hosted Olympus interface. Enter the HTTPS URL of your own deployment on first launch. No account, host credential, or service secret is bundled in the APK.

| Entry | Implementation |
| --- | --- |
| Google Drive, My Drive, uploads, account connections | Complete hosted workspace; native My Drive remains available separately |
| MEGA | Complete hosted workspace; native shared-link reader remains available |
| Telegram library and Cloud | Complete hosted catalog, metadata, reconstruction, operations and storage |
| Íris, Íris collection, image catalog | Complete hosted discovery, transfers, ZIPs, illustration organization and reference search |
| RHEA / MCP | Complete hosted assistant connection, consent and grant management |
| Scrinium | Hosted integration page; encrypted backup/restore requires the configured Obsidian companion, and Scriptorium requires its own deployment |
| Local files and Shaft | Native Android Storage Access Framework, sharing and on-device artist organization |
| Native Drive/Íris/Telegram/catalog/MCP | Existing native transfer and query tools, with direct access to the full corresponding module |

Hosted routes use the system browser or Custom Tabs, not a WebView or an injected JavaScript bridge. This preserves the deployed React/TypeScript interface, browser file selection, OAuth and Cloudflare Access policies. The native and browser sessions are separate. Native Access login requires Managed OAuth, PKCE redirect registration and the configured server features described in [the full Drive guide](android-full-drive.md).

For standalone Olympus, enter its HTTPS origin or a URL under /olympus. Older RHEA routes under /rhea may be entered explicitly; for a Private mirror whose API prefix is /api/relay, select **Espelho Private (API Relay)**. Feature availability (including Scrinium) depends on the actual mirror version and enabled services. No new backend privileges are granted.

## Build and verification

Use JDK 21 and Android SDK 35, Build Tools 35.0.0:

```sh
cd apps/android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

The Android CI workflow verifies the APK signature and manifest, exports `olympus-alpha-v0.0.1.apk` and records SHA-256. Android 8.0/API 26 or later is required. The application ID and OAuth callback scheme are preserved for compatibility. The version code increases to 5.

The CI APK is a **debug-signed distribution candidate for alpha testing**, not a Play Store or production-signed release. Debug signing keys may differ across machines/runs; do not uninstall an older build without first preserving its local data. Use a stable owner-controlled signing key before future public upgrades.

## Acceptance checklist

- Install and open on a physical or emulated Android device; verify branding and tap targets.
- Configure a deployed workspace, log in through the browser, and open each hosted module directly.
- With a dedicated test account, verify upload/download, MEGA shared browsing, Íris scan and ZIP/transfer, Telegram read/proposal/rebuild preview, catalog comparisons, and MCP grant/revocation.
- Exercise native local file share and Shaft organization using copied test files; test pause/resume and return from native OAuth with a configured Access provider.
- Verify the Scrinium companion and Scriptorium against the actual host.
- Do not claim production acceptance based on compilation alone. Backend services and real credentials are intentionally not part of the public build.
