# Iris daily archive pilot

Use one private Linux host with systemd, Node 24.24+ and a checkout at
`/opt/rhea`. The service is single-owner, with one persistent SQLite ledger.
The timer runs at 18:00 America/Campo_Grande and catches up after downtime.
Keep both units disabled until an isolated test with a dedicated Shaft folder
and disposable artist folder succeeds. The first run establishes the time
boundary for each mapping. Later runs process newer posts only.

Provision a root-only /etc/iris-shaft.env outside the checkout. Supply
HYPERION_CLIENT_ID, HYPERION_CLIENT_SECRET, HYPERION_REFRESH_TOKEN (offline
Drive grant), IRIS_SUB, DANBOORU_FAVORITES (existing Iris JSON account
format, same subject), optional DANBOORU_READ and SHAFT_ROOT (Drive folder ID).
The private SHAFT_ARTISTS setting is a JSON array, for example

    SHAFT_ARTISTS='[{"tag":"example_artist","pixiv":"123","folder":"exampleFolderId"}]'

Use exact artist tags and direct child folder IDs verified under Shaft.
Omit pixiv for Danbooru-only mappings. Browser follows and IndexedDB history
are device-local. New follows currently require updating this private list.
A successful archive also requests a Danbooru favorite for each matched post.
Pixiv access uses the existing public Iris reader. AI and adult filters are on.
Cross-platform matching needs an explicit work link or Pixiv ID. Ambiguous
pages and incomplete scans leave the artist pending for the next run.
Check the service exit code and pending artist indices in the journal.
Disable the timer to pause. Preserve the ledger across restarts.
