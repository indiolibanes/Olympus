# Olympus Android · 0.0.2 alpha

The Olympus Android alpha prioritizes native tools while keeping explicit access to the complete hosted interface. Local and cloud libraries appear side by side; selecting and inspecting a local folder does not require a workspace login. Enter the HTTPS URL of your own deployment on first launch. No account, host credential, or service secret is bundled in the APK.

| Entry | Implementation |
| --- | --- |
| Google Drive, My Drive, uploads, account connections | Native My Drive listing, search and transfers; scoped Olympus folder and advanced account/upload management remain hosted |
| MEGA | Native shared-link reader; advanced operations remain hosted |
| Telegram library and Cloud | Native status and topic queries; reconstruction and storage remain hosted |
| Íris, Íris collection, image catalog | Native gallery discovery, local illustration organizer and collection queries; advanced transfers/ZIPs and reference search remain hosted |
| RHEA / MCP | Native connection queries; consent and grant management remain hosted |
| Scrinium | Hosted integration page; encrypted backup/restore requires the configured Obsidian companion, and Scriptorium requires its own deployment |
| Local files and Shaft | Native Android Storage Access Framework, sharing and on-device artist organization |
| Native Drive/Íris/Telegram/catalog/MCP | Existing native transfer and query tools, with direct access to the full corresponding module |

Hosted routes and native service sign-in use the same default Android browser via an HTTPS web intent, not Custom Tabs, a WebView or an injected JavaScript bridge. This preserves the deployed React/TypeScript interface, browser file selection, OAuth and Cloudflare Access policies. The native and browser sessions are separate. Native Access login requires Managed OAuth, PKCE redirect registration and the configured server features described in [the full Drive guide](android-full-drive.md).

For standalone Olympus, enter its HTTPS origin or a URL under /olympus. Older RHEA routes under /rhea may be entered explicitly; for a Private mirror whose API prefix is /api/relay, select **Espelho Private (API Relay)**. Feature availability (including Scrinium) depends on the actual mirror version and enabled services. No new backend privileges are granted.

The native Iris and MEGA surfaces use separate violet and red palettes, including tinted controls and dialogs. Screen and dialog transitions are brief and respect Android's animation settings. Local file selection reports the granted scope, saved shortcuts or temporary access, and ongoing reading. The illustration organizer verifies persisted read/write access before reading, shows scan phases, and offers optional progress notifications without making them a prerequisite for local storage.

## Build and verification

Use JDK 21 and Android SDK 35, Build Tools 35.0.0:

```sh
cd apps/android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

The Android CI workflow verifies the APK signature and manifest, exports `olympus-alpha-v0.0.2.apk` and records SHA-256. Android 8.0/API 26 or later is required. The application ID and OAuth callback scheme are preserved for compatibility. The version code is 6.

The CI APK is a **debug-signed distribution candidate for alpha testing**, not a Play Store or production-signed release. Debug signing keys may differ across machines/runs; do not uninstall an older build without first preserving its local data. Use a stable owner-controlled signing key before future public upgrades.

## Acceptance checklist

- Install and open on a physical or emulated Android device; verify branding and tap targets.
- Configure a deployed workspace, log in through the browser, and open each hosted module directly.
- With a dedicated test account, verify upload/download, MEGA shared browsing, Íris scan and ZIP/transfer, Telegram read/proposal/rebuild preview, catalog comparisons, and MCP grant/revocation.
- Exercise native local file share and illustration organization using copied test files in arbitrary granted folders (internal or SD card), including rename-only, preview, pause/resume, and the legacy Pictures/ShaftImages layout. Verify return from native OAuth with a configured Access provider.
- Verify the Scrinium companion and Scriptorium against the actual host.
- Do not claim production acceptance based on compilation alone. Backend services and real credentials are intentionally not part of the public build.
