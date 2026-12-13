# Iris daily archive pilot

Use one private Linux host with systemd, Node 24.24+ and a checkout at
`/opt/rhea`. The service is single-owner, with a persistent SQLite ledger.
The timer runs at 18:00 America/Campo_Grande and catches up after downtime.
Keep the timer disabled until an isolated test with a dedicated Shaft root
and disposable artist folder succeeds.

## Artist sources

Provision a root-only `/etc/iris-shaft.env` outside the checkout. Supply
`HYPERION_CLIENT_ID`, `HYPERION_CLIENT_SECRET`, `HYPERION_REFRESH_TOKEN` (offline
Drive grant), `IRIS_SUB`, `DANBOORU_FAVORITES` (existing Iris JSON account format,
same subject), optional `DANBOORU_READ` and `DANBOORU_USER_ID`, and `SHAFT_ROOT`
(the Drive folder ID).

Private artist mappings can specify Danbooru, a public Pixiv artist ID, or both.
Destination folder IDs must be under Shaft. Set `backfill` to walk older posts
in bounded pages. Change `backfillRevision` to start an independent historical
scan for the same mapping while keeping archive receipts.

    SHAFT_ARTISTS='[{"tag":"example_artist","pixiv":"123","folder":"exampleFolderId","backfill":true}]'

Set `SHAFT_SAVED_SEARCH_LABEL` to import exact artist tags from the authenticated
Danbooru saved-search list and `SHAFT_ARTIST_PARENT` to the root or folder under Shaft
designated to hold their per-tag folders. The importer verifies each tag against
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
remains available separately. A confirmed Pixiv original uses the Pixiv artist
identity, while an explicit mapping can associate it with the same destination
as its Danbooru tag.

For shared destinations with the Hyperion archive pilot, provision the same
`SHAFT_ARTISTS`, `SHAFT_ROOT` and owner `IRIS_SUB` on the web deployment as in
the pilot environment. Update both environments when changing a mapping to a
different Drive ID. Renames and moves within the configured Shaft root retain
the folder ID and are picked up from current Drive metadata. An out-of-scope
or ambiguous configured destination stops that file.

Without an explicit mapping, the browser uses `Illusts/Danbooru/<tag>` or
`Illusts/Pixiv/<artist> (<id>)`. Create the provider collections beforehand.
Existing Pixiv folders are matched by the ID suffix, so a display-name edit
does not create a second folder. The browser creates an artist folder only
when the attribution and provider collection are unambiguous.

## Reconciliation and recovery

The job reads a paginated, recursive inventory under Shaft, including Illusts.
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
