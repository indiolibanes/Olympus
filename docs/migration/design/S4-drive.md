# S4 Drive contracts

Baseline de98f7a, reconciled at 54abb7f. D7 keeps the paused S3 shell independent.
Keep Astro as shell and bundler under D4. Future React roots must have one owner,
mount through bundled scripts and release listeners, pending work and object URLs
on teardown. Keep the Portuguese UI, visible text, tab order and native controls.
Treat provider names and content as data. Read identity and capabilities from status.

## Conventions

Paths below are relative to host.api (/api/rhea here). H denotes host.header
(X-Rhea), S denotes host.storage (rhea). Never bake those defaults into a port.
JSON POSTs use Content-Type application/json. Activity writers delegate to
S-activity v1 (journal, transfers) and its rhea:activity-changed notification.
Do not copy the journal into component state as a second persistent source.
Unless specified below a file adds no event, lazy import, store, header or request.

## Nine ownership boundaries

### file-icons.mjs

Static dependency of cloud-browser, explorer and gdrive/browser only. fileKind
uses lowercased MIME before the filename extension. kindLabel falls back to
Arquivo and shortDate returns a short pt-BR date or an empty string. glyph returns
an SVG in the SVG namespace, viewBox 0 0 24 24, aria-hidden true, focusable false,
class fx-glyph by default, one path and fallback other. Preserve the empty class
argument. fileIcon returns a decorative span.fx-icon with data-kind and aria-hidden
around that SVG. Attribute order affects serialized output. No IDs, landmark,
focus, events, I/O or dependence on connectivity, errors or account.

### explorer.mjs

rhea.mjs imports this lazily and calls mountExplorer(openPreview) for the
workspace. MEGA has an independent explorer. Preserve #explorador, navigation
#explorer-breadcrumbs, #explorer-tools, #explorer-status, #explorer-files,
.fx-row.explorer-row, .fx-name, .fx-meta, .fx-menu, skeletons, empty row,
selection, search/order/filter, more, file and directory pickers. #explorer-action
uses #explorer-form, focuses the name when applicable and restores the connected
trigger on close. Escape closes a menu and focuses summary. Handle click, toggle,
input, change, keydown, submit, cancel, close, popstate, rhea-explorer-activated,
rhea-explorer-reload and rhea-drive-changed. Row picking dispatches change.
Keep folder history (rheaFolder), the preview callback and upload parent.

Use tools for files and destination pagination (H-Account), metadata?id,
download?id links, bootstrap, folder, rename, move and confirmed trash with
the captured account. Movement uses the activity journal. No separate preferences.
Preserve loading, empty, disconnected, offline and provider messages, stale
response checks, selection reset and per-item outcomes for partial operations.

### cloud-browser.mjs

The workspace preview imports this controller statically. It is the full Drive
disclosure, distinct from the Telegram Cloud route. #cloud-browser toggle loads
on opening. #cloud-search submit, #cloud-trail nav, #cloud-items .fx-row,
.fx-main, .fx-actions, #cloud-next, #cloud-status, #cloud-bar and data-selected
with aria-pressed reflect the current page. Click and dialog close control
#cloud-dialog, selecting the rename input, with cancel and backdrop dismissal.
GET mobile-drive?list=1 with folder/search/page. Link mobile-drive-connect?from=web.
POST mobile-drive-rename and -move with account, folder, fileId and version in
JSON, -disconnect with {}. No custom account header. Consume cloud-drive in URL.
Emit document rhea:activity-account with account or empty string. Journal moves.
Ignore stale generations and discard selection on account mismatch. Gate writes
while busy. Configuration, consent and retry are separate. Offline/error hides
the listing and exposes retry. No local list cache.

### src/pages/rhea/gdrive/[...entry].astro

getStaticPaths emits only the bare entry when rheaPages is enabled. It renders
Explorer without collection. No wrapper, focus target, events, storage, API,
state handling or deferred script of its own. Preserve the separate Iris Acervo
entry which passes collection. Neither entry owns browser logic.

### gdrive/Explorer.astro

Both /rhea/gdrive and /rhea/iris/acervo share this document. Preserve pt-BR,
data-rhea-page gdrive/iris and data-drive-explorer drive/illustrations, settings
before paint, .skip to main.gd-main#conteudo (tabindex -1), .side-nav and
.section-nav with aria-current, .gd-hero and the collection return link.
#gd-consent, #gd-setup, #gd-connect (mobile-drive-connect?from=gdrive or iris),
#gd-retry precede hidden #gd-app (tabindex -1). Keep #gd-rail data-view or
data-collection, #gd-account, #gd-trail, #gd-folders, #gd-files, #gd-status,
#gd-selection, #gd-detail, #gd-recog, #gd-dialog and polite #gd-toasts.
Static script imports ./browser.mjs. Native navigation and form semantics remain.
No template store or fetch. The controller owns connection, errors and identity.

### gdrive/browser.mjs

Side-effect entry for that document only. It is not imported by cloud/browser.
Render .gd-folder and .gd-row-item, checkboxes, menus, list/grid, busy states,
search, order, filters, details, bulk actions and recognition. Click, input,
change, toggle, submit, close, dragstart/over/leave/drop/end and keyboard drive
the UI. Slash focuses #gd-q, Delete requests trash outside trash, Escape closes
the menu before clearing selection or detail. Focus the dialog field or confirm,
restore opener, focus #gd-detail-name and route duplicate review to #gd-recog-status.
Emit rhea:activity-account on document. Scope collection discovery to Illusts,
preserve Shaft and artist navigation, image filtering and duplicate safeguards.

Local storage rhea-{gdrive,iris-acervo}-{layout,order} uses literal prefixes.
Denied storage defaults to list/name. S-gdrive v1 stores models and authors.
Use the shared journal. Recognition defers image-catalog-tagger and
image-catalog-embedding through recognize.mjs. Preserve session and task guards,
abort handling, account check before applying previews, offline/error feedback,
empty state, consent, retry and setup. Do not carry selection into another account.

driveClient uses mobile-drive and suffixes -info, -characters, -pixiv,
-image and -reference (image/* for blobs), -download (Accept */* and H-Account).
JSON reads use Accept application/json, manual redirect and no-store. JSON POST
-rename, -move, -trash including restore and duplicate proof, -star, -copy,
-folder and -organize send account in the body and version where required.
-disconnect posts {}. Keep external open links isolated with noopener/noreferrer.

### oauth-tab-sync.mjs

tools calls watchOAuthTabReturn. oauthReturnCode accepts exactly one drive
parameter in RETURN_CODES (connected, erro or enumerated OAuth outcomes).
BroadcastChannel S-oauth carries only {type: 'oauth-return', code}. Validate
incoming type and code. No credentials, persisted storage, DOM, navigation or
API. Visible window focus and document visibilitychange notify with null,
throttled to 750 ms even without a channel. Cleanup removes listeners and closes
the channel. tools refreshes authoritative status for success, error or account
change. No independent offline identity.

### tools.mjs

Static workspace integration. rhea.mjs consumes setup, enqueue, preview/cleanup
and openOnDrive. explorer uses account, destination, bootstrap, queue and JSON
helpers. mcp-panel, character-reference-panel and image-catalog-panel use
request/json, the catalog also uses openOnDrive. Keep exports stable for callers.
No direct Library import was found. mcp/tools is unrelated. request returns the
Response with manual redirect, no-store, Accept application/json plus overrides,
localized network error, opaque redirect 401 and status/code from HTTP errors
including 503 fallback. json decodes. openOnDrive returns a.editorial-action
with encoded id, _blank and noopener noreferrer. Revoke preview URLs.

Keep #drive-status, #drive-connect, #drive-check, #drive-disconnect,
#drive-smoke-upload, #upload-destination and its reset, #image-catalog-link
and same-tab confirmation if bytes are volatile. Click, media error, pagehide
and persisted pageshow govern setup and refresh. Coalesce status calls, retry
only drive_refresh_pending after 900 then 1800 ms. Reflect connection, expiry,
diagnostics and failures. Bind queue owner and account before notifying window
rhea-drive-changed. Debounce rhea-explorer-reload 250 ms on completion.
Use status, files, preview?id, POST disconnect, bootstrap and the upload calls
below. Local destination key joins encoded S, upload-destination, owner and
account with colons. No key without both IDs. Do not transfer folder preferences.

### upload-panel.mjs

tools mounts the panel with api, complete and openOnDrive. Preserve #upload-panel,
#upload-summary, #upload-batches, section progress, ul.file-list,
li.rhea-upload-row keyed by item ID, bdi, .meta and .rhea-controls. Retain nodes
and native button focus across progress changes. Rebuild actions on state,
data availability or removability change. Click drives retry, keep, ignore,
cancel and terminal history removal. Window online/offline re-evaluate the queue.
No direct transport. Delegate to upload-queue, upload-scene and tools. Show
volatile bytes, waiting parent, offline, login, paused, failed and conflict
distinctly. Only confirmed transfers reach full completion.

D7 leaves UploadAbyss.astro, details#enviar, #drop, SVG IDs, navigation and
view selection with S3. Existing shell drag/drop and picker paths feed enqueueFiles.
S4 updates #upload-scene data-phase, #abyss-percent first text node, #abyss-headline,
#abyss-detail and #abyss-bytes in place. No replacement markup or parallel queue.

## Upload identity and lifecycle

- One batch UUID per add, a distinct stable UUID per file and directory. Share
  each directory path within the batch. Store S-uploads v1, store uploads,
  compound key [owner,id], owner index. Pin the destination account, await the
  synced parent and use its remote ID. Offline waits, absent identity requests
  login, mismatches pause. Restore interrupted transfers as waiting. Missing
  nonterminal bytes require reselection. Retain at most 48 MiB per file and
  128 MiB total, falling back to metadata. Valid files are 1 byte to 512 MiB.
- Default concurrency two, clamped to one through four. Serialize identical
  [account,parent,name] in the pump. When available use rhea-upload-{id} locks
  and rhea-bootstrap-{owner}-{account}. Re-read terminal state and proofs.
  Folder POST folder uses uploadId=item.id. File POST reserve sends original
  name, size, mimeType and parent. The server reserves a distinct Drive ID.
  POST start supplies H-Reservation and keepBoth. Pin H-Account throughout.
- PUT chunk uses H-Upload and Content-Range. Probe an existing ticket with
  bytes */size before retransmission. Restart expired/invalid tickets with
  the same reservation. Confirm ID and exact file size. A missing status, 429
  or 5xx permits five total attempts with 500/1000/2000/4000 ms waits plus
  under 200 ms jitter. Stop on offline, guard or 401. Manual retry preserves
  identity, proof and sticky keepBoth. Never invent a new file on lost response.
- A different ID with the same name in the parent produces 409 name_conflict.
  Equal size changes the message. Manter ambos reuses the reservation and
  original name with keepBoth true. No suffix, overwrite or silent rename.
  Ignorar cancels. Active or terminal items ignore cancellation. Cancel clears
  data, stored, reservation and ticket, persists the row and recursively cancels
  unfinished descendants. Removing history is separate and never deletes Drive data.

## State inventory before S4 tests

| State or invariant | Existing coverage and gaps |
| --- | --- |
| Empty, loading, error and recovery | ui-states-smoke.py workspace and Drive/collection, ui-screenshots.py selected rows. Full Drive disclosure missing. |
| Offline | ui-states-smoke.py, ui-upload-smoke.py and queue tests. Disclosure missing. |
| Disconnected, setup, renewal | ui-states-smoke.py, rhea-oauth-diagnostics and rhea-oauth-same-tab. |
| Changed account and tab return | ui-identity-smoke.py, rhea-oauth-tab-sync and rhea-upload-queue. Disclosure move invalidation missing. |
| Long names and 390 px | ui-states-smoke.py at both widths, ui-screenshots.py, ui-routes-smoke.py. Exact decorative SVG and tile serialization missing. |
| Themes and motion | ui-screenshots.py Floresta and selected Marfim/Terra, contrast, serious and no-preference workspace. Harness defaults to reduced motion. Full cross-product missing. |
| Keyboard and focus | ui-states-smoke.py tab/Enter, rhea-gdrive-page structure. Full modal return matrix missing. |
| Upload progress, lost reply and retry | ui-upload-smoke.py, rhea-upload-scene and rhea-upload-queue. Exact retry ceiling, backoff, stable ID across conflict and cancellation cleanup missing. |
| Multiple files and folders | rhea-upload-queue covers concurrency, directory restoration and account pinning. Recursive cancellation and active cancellation guard missing. |
| Later integrations | rhea-drive-boundary/smoke, rhea-gdrive-routes/service, rhea-mobile-drive and ui-mega-smoke.py cover adjacent contracts, not direct icon output. |

## Stage sequence

1. Characterize decorative DOM, conflict identity, retries and cancellation first.
   Migrate file-icons alone because it has no state, network or mount lifecycle.
2. Isolate OAuth signaling before changing status or session orchestration.
3. Exercise missing disclosure states and modal focus, then port the small
   cloud-browser controller before the workspace explorer.
4. Preserve tools exports and account transitions, then migrate panel behavior
   against the queue tests. Recheck recovery and conflict decisions with the shell.
5. Port explorer with the recorded tools and activation contracts. Exercise both
   workspace paths and all deferred boundaries.
6. Split full Drive behavior by listing, dialogs and recognition under shared
   Drive/collection tests. Close theme and motion gaps before changing shared
   Explorer markup and its route adapter last. Review both consumers and repeat
   the upload exit checks. Only item 1 belongs to S4-R01.

## S4-R03 disclosure implementation

Keep the Astro script and cloud-browser.mjs as the statically linked host
adapter. cloud-disclosure.ts owns the document listeners, native form,
dialog, request generation, selection and write lock. It renders a temporary
skeleton only between listing lifetimes. After a connected read, dynamically
load CloudListing.tsx and recheck the generation. Mount through foundation/mount
in #cloud-items, with a portal into #cloud-trail. Both are empty before ownership
changes. Update selection in place so keyboard focus survives. Release the root
before loading a different page. The shared glyph path source keeps SVG output
identical. Avoid loading the React renderer for closed or disconnected Drive.

One abort signal owns the document listeners and requests. Preserve a page
entering the back-forward cache. Otherwise invalidate reads and dispose the
root on pagehide. The shell's activity log remains a separate owner. The
service returns string IDs, versions and names. An invalid connected listing
cannot supply action targets. Keep the local recovery button on a failed read.

## S4-R10 notifications

Mount a single React root inside the existing polite #gd-toasts region.
Keep insertion order, keyed sibling identity, data-tone, literal text and
the optional Desfazer button. Schedule one timer per notification (default
8000 ms, caller overrides preserved). Remove the entry synchronously before
calling undo and report a rejected undo as a yellow notice. Keep callbacks
and account-bound requests in browser.mjs. Retain timers on persisted
pagehide, clear timers and unmount on disposal. Ignore subsequent notices.
