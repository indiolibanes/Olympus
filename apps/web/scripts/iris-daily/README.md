# Iris daily archive pilot

## GitHub Actions

`.github/workflows/iris-daily.yml` runs the job every day at 18:00
America/Campo_Grande (22:00 UTC), and on demand. Add these repository secrets
under Settings, Secrets and variables, Actions: `HYPERION_CLIENT_ID`,
`HYPERION_CLIENT_SECRET`, `HYPERION_REFRESH_TOKEN` (offline Drive grant with
write access), `IRIS_SUB`, `SHAFT_ROOT` and `SHAFT_TAGS` (Danbooru artist tags
separated by spaces). `SHAFT_ARTISTS`, `SHAFT_SAVED_SEARCH_LABEL`,
`DANBOORU_READ`, `DANBOORU_USER_ID` and `DANBOORU_FAVORITES` are optional.
While a required secret is missing the run ends with a notice and does nothing.

The ledger is kept in the Actions cache, encrypted with a key derived from the
secrets. If the cache is lost, the job starts again from that day. GitHub
disables schedules in public repositories after 60 days without activity.

## Linux host


Use one private Linux host with systemd, Node 24.24+ and a checkout at
`/opt/rhea`. The service is single-owner, with a persistent SQLite ledger.
The timer runs at 18:00 America/Campo_Grande and catches up after downtime.
Keep the timer disabled until an isolated test with a dedicated Shaft root
and disposable artist folder succeeds. The Shaft folder must be directly under the outer Illusts folder.

## Artist sources

Provision a root-only `/etc/iris-shaft.env` outside the checkout. Supply
`HYPERION_CLIENT_ID`, `HYPERION_CLIENT_SECRET`, `HYPERION_REFRESH_TOKEN` (offline
Drive grant), `IRIS_SUB`, `DANBOORU_FAVORITES` (existing Iris JSON account format,
same subject), optional `DANBOORU_READ` and `DANBOORU_USER_ID`, and `SHAFT_ROOT`
(the Drive folder ID).

Private artist mappings can specify Danbooru, a public Pixiv artist ID, or both.
Configured artist folder IDs apply only in the matching archive branch. Set `backfill` to walk older posts
in bounded pages. Change `backfillRevision` to start an independent historical
scan for the same mapping while keeping archive receipts.

    SHAFT_ARTISTS='[{"tag":"example_artist","pixiv":"123","folder":"exampleFolderId","backfill":true}]'

Set `SHAFT_SAVED_SEARCH_LABEL` to import exact artist tags from the authenticated
Danbooru saved-search list into `Illusts/Danbooru`. The importer verifies each tag against
Danbooru's artist records. A unique existing folder with the same name is reused.
Explicit mappings override imported ones. Newly imported artists start historical
scans automatically. The label limits the import to the selected searches.
Searches with multiple tags and local browser follows are outside this importer.

Filters for adult content and generated images are on by default. Explicit
Danbooru mappings can enable `includeAdult` and `includeAi` independently.
The image reader still enforces its supported sizes and formats. Pixiv uses the
existing public web reader, whose endpoints can change. It reads the public
artwork catalogue of explicit artist IDs and artwork links from Danbooru.
Account Following and Bookmarks themselves require a separate import path.
Privately followed artists can be mapped by their public profile IDs.

## Direct export from Iris

Select illustrations from Danbooru or Pixiv, confirm download permission, then
choose **Salvar na pasta do artista**. The browser prepares the originals and
uploads them to the connected Drive with per-file receipts. The ZIP action
remains available separately. Both the browser and the scheduled archive route
the original that is actually saved:

- Danbooru originals: `Illusts/Danbooru/<artist tag>`.
- Pixiv still images, including verified substitutes: `Illusts/Shaft/Illusts/<artist> (<id>)`.
- Pixiv GIFs: `Illusts/Shaft/Ugoira/<artist> (<id>)`. The Drive organizer also uses
  this branch for existing Pixiv videos.
- `Illusts/Portfolio` is available in Acervo and the Drive organizer.

Create the collection folders before archiving. Existing artist folders in the
appropriate branch are reused by tag or by the Pixiv ID suffix. A configured
Hyperion mapping can select an artist folder in the matching branch, including
after a rename. Provision the same `SHAFT_ARTISTS`, `SHAFT_ROOT` and owner
`IRIS_SUB` on the web deployment as in the scheduled pilot if both need to use
those IDs.

## Reconciliation and recovery

The job reads a paginated inventory of Danbooru and both archive branches inside Shaft.
Before fetching Danbooru media, it checks the API file checksum and byte count
against Drive metadata. For sources without a comparable checksum, the job reads
the image and checks SHA-256 before writing. Files already present are recorded as
manual when they lack a matching Iris upload marker. Existing files keep their
Drive locations. Each attempted upload uses a retained Drive ID and is verified
against the expected hash. Iris sends a Danbooru favorite only after confirming an
Iris-archived image. An already present manual image needs neither write.

The ledger records the daily and historical results separately. A manual-only
daily result means the observed new work was already present and the daily scan
finished. A mixed day still archives missing items. Publication metadata and
page cursors delimit the historical and daily work. Historical progress advances
after the page is processed. Set `SHAFT_HISTORY_PAGES` between 1 and 10 to bound
historical pages per source and artist per run (default 2). Large imports take
multiple runs. Missing images, unsupported formats and ambiguous linked originals
are counted. The Danbooru copy is used if a linked Pixiv original is unavailable or
the exact page cannot be established. Transient provider or upload errors leave
work pending. Logs contain artist indices and counts.

Disable the timer to pause. Preserve the ledger across restarts and backups.

## Moving Iris to another domain

The scheduled service invokes the Iris readers locally. It keeps the same Drive
root, artist configuration, provider credentials and SQLite ledger when the web
domain changes. Keep its stable owner scope when copying the service state.

For the web interface, configure the production origin and branch and attach the
new hostname to the intended Access application. The same Cloudflare Access
application keeps its audience. A new application needs its own AUD in
`RHEA_ACCESS_AUD` (or the host's equivalent). Confirm the verified owner subject for
subject-bound settings. If the Pages project changes, provision its bindings
there. The browser establishes an Access session on the new hostname.

Register the exact new Google OAuth callbacks before switching the web host.
The canonical RHEA routes end in `/api/rhea/callback` and
`/api/rhea/mobile-drive-callback`. Verify the separate Private relay callbacks
against their host configuration. Keep the callback on the old host during the
transition as needed. The service's existing refresh grant stays with its OAuth
client and Drive user. Origin-local follows and download history require a
separate export or sync to appear on the new hostname.
