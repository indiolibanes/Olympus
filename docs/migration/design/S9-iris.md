# Stage 9 — Íris

Base `16f127a815c48a4121c8503babcced8c2860bd0d`. The Astro page owns
the shell and initially closed disclosures. The browser controller keeps
the scan cursor, selection, transfer state, focus and approval actions.
The existing Drive action and Shaft controls already have React roots.

| View | Browser contract | Persistence and service boundary |
| --- | --- | --- |
| Discovery and selection | Native form and filters, scan and pagination, result focus, selection and unavailable rows. Keep the initial, busy, empty, error, offline and cancellation states. | Íris scan and file requests use the existing host API. The controller merges by history key, reconciles hidden keys and retains per-item availability. |
| Following | Native filters, followed tags and recent items, manual refresh, storage events and visibility polling. Preserve the transfer-rights checkbox and link and button labels. | The host-prefixed `-iris-following-v1` Web Storage key retains tags and cursors. Use existing Íris requests and download history. |
| Naming and lessons | Keep original names, optional previews and the existing catalog correction flow. | The host-prefixed `-iris-learning` database remains at version 1 with `lessons`. The optional naming cache and model store keep their existing keys. |
| Shaft | Existing React view preserves auto-refresh, pause, progress, recovery and the Drive connection error. | The host-prefixed `-iris-shaft` database remains at version 1 with `entries` and `meta`. Keep the Drive and Pixiv boundaries and the duplicate-review URL. |
| ZIP and Drive | Keep explicit rights confirmation, progress, interruption, retry, download and Drive receipts. | The host-prefixed `-iris-zip` database remains at version 1 with `job` and `entries` and retains the Web Lock. The history database remains at version 1. Resume records keep their existing fields and original entry indices. |

Start with the read-only scan omissions list. Keep the native disclosure,
summary and result visibility. Render the existing citation labels and
omission reasons into the existing list with React. Derive the status
count in the scan controller so it can announce the completed scan
without relying on the render timing. Preserve the order of source
omissions and file-size exclusions as well as the existing origin links.

Validate at 390 and 1200 px with the built-page harness and pinned
Chromium. Compare route and screenshot outputs against the build from
`main`. Reuse the same origin and browser database to verify that the
branch can read a lesson and resume an unfinished ZIP created by `main`.
Use synthetic service responses for both builds.

## Followed tags and recent illustrations

Render the children of `iris-following-tags` and `iris-following-grid`
with React. Preserve the native disclosures and action controls. The
controller supplies the saved tags and the already filtered and ordered
items, limits the displayed thumbnails, opens a source and handles tag
removal. Once removal is saved, focus moves to the first remaining tag
action or to the follow summary when the list is empty.

The existing storage reader, refresh timing, history lookup, URL rules,
filters and approval gate remain in the controller. Keep the label,
thumbnail loading, referrer policy and text-only row for items without
a CDN thumbnail. Check pre-existing follow rows, keyboard actions,
thumbnail loading, filter changes and partial and final removal at
both reference widths.

## Batch results

Render the children of `iris-batch-list` with React. The workbench
controller supplies the file label, origin, outcome and original batch
index. Missing files precede prepared or requested files. Retain the
native disclosure, summary and aggregate retry controls. Individual
actions use the existing download handler and restore focus to the
same file after a success or error, including when its row moves.

The existing rights checkbox and active job gate control all download
and retry actions. The controller owns the ZIP, Drive and Pixiv state.
Check a partial batch, an archive retry restricted to missing files,
an individual failure and recovery, and a new ZIP for the full batch
at 390 and 1200 px. Use synthetic originals and compare the open list
in both builds.

## Pixiv curation

Render the children of `iris-pixiv-curation-list` with React. Show one
row per Pixiv work after its download is requested. Preserve the three
local states, the work link with its separate tab and the existing
instructions in the Astro shell.

Keep `favoritedAt` and `sourceAt` in the existing download history. The
controller records the curatorial confirmation first and requires the
link for that work to have been opened in the current page before the
second confirmation. This confirmation records what the user reports
doing on Pixiv. Verify the per-work prerequisite, duplicate pages and
both saved states after reload at both reference widths.

## Search result media cards

Render the children of the native `iris-grid` with React. Keep the
thumbnail, name and tooltip, source link, availability and content
labels. Give every displayed card a stable key for the lifetime of its
search. A later page keeps the cards that are still visible and adds
new results. Hidden keys remove their cards from the gallery.

The controller owns the selection set, request lifetime, archive
reset and rights checkbox. Use those values to render the checkboxes,
including the state restored from a saved ZIP. Keep the existing
bookmark and download timestamps and their labels. Verify manual and
bulk selection, same-card retention on append, hidden-row removal,
download history updates, and history reload at both widths.

## Saved ZIP recovery and diagnosis

Characterize the recovery region in the built Íris page before moving
its markup. The native status announces the saved position. An incomplete
ZIP offers resumption, a completed ZIP offers reopening, and a partial
archive's diagnosis points to the missing-only operation. While resuming,
the workbench exposes a pause control and blocks competing actions. After
a pause, focus returns to the resumption button.

The diagnosis reads the saved checkpoint in the existing version 1
database. Check waiting originals, prepared bytes, preparation failures
and the recovery guidance without modifying the checkpoint or requesting
originals. Exercise the error shown when another tab discards the saved
job. Resume a checkpoint made by the base build at both reference
widths, checking the request sequence and ZIP contents after completion.
Keep the separate Drive-stage diagnosis under the existing standalone
checks.

## Saved ZIP recovery presentation

Use a typed React view inside the existing recovery section. Render the
status, live progress, diagnosis and the four native buttons. Keep the
IDs, label relationships, visibility rules and focus after pausing.
The same button nodes should remain available across checkpoint and
diagnosis updates.

The workbench controller supplies the displayed state and handles every
action. Keep the checkpoint format, Web Lock, archive access request,
abort handling, discard confirmation and Drive receipt reconciliation
on their existing paths. Compare the recovery captures and run the
cross-build, shared-browser identity and standalone Drive checks from
the previous round.

## Active transfer feedback

Characterize the workbench's native progress element, live status,
pause button and download actions before migrating their presentation.
Check a ZIP while the next original is in flight, during a resumed
pause and after the ZIP is ready. An individual download uses its own
outcome and cancel label.

For a foreground Drive upload, distinguish the position of the file
currently being sent from the count of confirmed receipts. Check both
values while responses are held, and record when the progress element
and pause button disappear. A background transfer reports through a
separate status region.

## Foreground transfer presentation

Render the foreground action row, native progress element and atomic
status region in one typed React view. The controller supplies the
prepared or confirmed count, maximum, label, visibility and feedback.
The existing prepare, Drive and cancel actions remain connected to
their current handlers. Retain the background and following status
regions and the separate saved ZIP recovery flow.

## Background and followed transfer feedback

Characterize the background status, interruption action and last
transfer disclosure with synthetic server receipts. Check a failed
status read, a failed interruption request, the accepted request
while the current file finishes, and the stopped job after reopening
the page. Verify that confirmed receipts reach the gallery history.

Characterize the separate export status and pause action for followed
illustrations. Check the rights confirmation, an in-flight resume
that the operator pauses, and the transition from a partial export
to completion without requesting duplicates.

## Background and followed transfer presentation

Render the background status, interruption action and last transfer
with a typed React view. Keep the native disclosure and its open
state while a finished job remains visible. The observer supplies the
visible state and status text and owns account binding, polling,
interruption and receipt persistence.

Render the followed export action, pause and atomic status with a
typed React view in their existing locations. The following controller
keeps the rights checkbox, focus and export eligibility. The workbench
continues to own checkpoints, reservations and resume or abort actions.
