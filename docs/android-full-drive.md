# Full Drive and native Android library

**Biblioteca local** and **Biblioteca na nuvem** are peer entry points on the
native home screen. The local organizer uses Android's Storage Access Framework:
select any accessible folder containing downloaded illustrations. It reads that
folder's direct files and recognizes supported Pixiv identifiers from filenames;
only verified metadata is used to normalize manually saved names. It creates
artist subfolders in the selected directory after the user reviews the plan.
For compatibility, if the selected folder is the external-storage Pictures
directory and contains the exact ShaftImages subfolder, the original
Pictures/ShaftImages → Pictures/Shaft/Illusts/Artist (ID) layout is preserved.
Rename-only keeps files in the source. The Android provider must grant read/write
access and support rename or move; OS-restricted roots cannot be selected.
Unverified pages, ambiguous artists, conflicting names and unsupported operations
are not forced. This is metadata/filename recognition, not visual similarity or
cross-provider deduplication.

**Biblioteca na nuvem** opens the native full Drive organizer and previews the
destination artist subfolders inside the selected Drive folder. The native
explorer also supports listing, search, uploads and downloads. It needs an
independent native Access session and a separately authorized Google account.
The scoped Olympus/RHEA and read-only MCP Hyperion permissions remain unchanged.

Background work can continue through the foreground service. Use **Pausar**
in the notification, then regenerate a preview to resume after interruption.
Android 15 and later can limit foreground data-sync time.

## Deployment prerequisites

1. Deploy the workspace Pages Functions.
2. Apply `apps/web/mcp-gateway/0006_full_drive_links.sql` to the bound
   `RHEA_MCP_DB`. The full Drive link has separate credentials from the
   existing folder-scoped `drive.file` and MCP links.
3. Use a separate Google web OAuth client. Register
   `https://YOUR-WORKSPACE/api/rhea/mobile-drive-callback` exactly.
   Configure `RHEA_FULL_DRIVE_CLIENT_ID`, `RHEA_FULL_DRIVE_CLIENT_SECRET`
   and `RHEA_FULL_DRIVE=true` in the protected environment. The Google
   `https://www.googleapis.com/auth/drive` scope requires separate consent.
4. In the workspace's Cloudflare Access application enable
   [Managed OAuth](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/)
   with public dynamic client registration and the exact redirect URI
   `org.rhea.workspace:/oauth/callback`. Keep loopback/localhost registration
   disabled unless separately required. Preserve the existing Access policies.
   The Android client uses authorization code + PKCE and stores its session in
   Android Keystore-backed encrypted storage; browser cookies and Google secrets
   are never copied into the APK. Managed OAuth alters non-browser 401 behavior,
   so do not enable it on an application that owns a conflicting OAuth server.
5. In the Android home screen choose **Entrar no workspace**. Complete the
   system-browser identity login and return to Olympus. Workspace authorization
   alone does not grant full Drive access. For the Drive organizer navigate to
   **Biblioteca na nuvem** and separately consent to the Google connection.
   Try a small folder of copied synthetic files before organizing a real collection.

The native Íris view uses a translucent violet gradient and exposes both local
organization and online discovery. Telegram, image catalog and MCP also have
native query screens. Íris keeps all its tools inside the app. Advanced
hosted-only actions elsewhere are explicitly labeled as web actions. The initial browser consent is necessary for secure OAuth; routine
native actions use the API instead of a browser page.

No changes to the RHEA-scoped folder or Hyperion's distinct MCP read-only grant
are implied by this Android UI update.
