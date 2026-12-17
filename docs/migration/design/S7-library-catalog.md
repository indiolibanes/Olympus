# Stage 7 — Telegram Library

The route stays in Astro. The existing Portuguese text, navigation, fragment
behavior, focus, shell, native dialogs and selectors remain the contracts.
React owns only the results lists migrated in each unit. Existing controllers
retain action ordering and confirmation until their individual migration.

## Ownership and boundaries

| Area | Primary files | Behavior to preserve |
| --- | --- | --- |
| Route and flow | `pages/library/[...entry].astro`, `TelegramLibrary.astro`, `library-flow.mjs` | Direct entry, legacy fragment landing, four steps, keyboard focus and advanced tools. Keep organization and rebuild wiring for S8. |
| Reader and preview | `telegram-panel.mjs`, `mtproto-panel.mjs`, `preview.mjs` | Host-derived paths, access and connection states, inventory, catalog search and letter selection, local corrections and duplicate suggestions. Preserve `rhea:telegram:catalog:v1:` keys and the original history records. |
| Metadata and evidence | `anime-metadata-panel.mjs`, `catalog-import-panel.mjs`, `episode-audit-view.mjs` | Keep provider interactions explicit, preserve the metadata cache and request contract. Preserve the shared episode audit export for S8. |
| Forum and comparisons | `forum-panel.mjs`, `collection-panel.mjs`, `recorded-audit-panel.mjs` | Keep topic selection, cursor and wait handling, clear superseded views, and preserve local versus backup evidence. |
| Mirror and series | `mirror-panel.mjs`, `series-library-panel.mjs` | Preserve approved write payloads and separate receipts. Reads can use POST. Confirm which operations write before changing any UI adapter. |

Preserve the host API prefixes, headers, storage formats and scope, mirror
exclusions, MTProto deploy files and shared module contracts. No changes to
Telegram services, server capabilities, approval gates or production data
belong in S7. All verification uses synthetic fixtures. Stage 3 remains
paused under D7. Stage 8 keeps rebuild, organization and solar rendering.

## R01 — read-only duplicate suggestions

Begin with the duplicate display in `preview.mjs`. The shared catalog still
calculates findings. The existing adapter groups them by ordered message IDs
and passes typed rows with the unchanged labels, counts and insertion order
to the view. Render the same list elements under `#duplicate-items`.
`TelegramLibrary.astro` installs the bundled view. Unbundled MJS entry points
retain the native list renderer used by the mirrored smokes. The history and
correction controllers retain their ownership.

Create the React root only after a nonempty snapshot needs the view. Empty
initial loads and empty inventories must avoid the React runtime for this
view. Apply only the latest snapshot after a deferred import. A reset or
reader disconnect must clear the count and results, including during a
deferred import. Final pagehide releases the view. Keep the existing text
rendering available if the optional renderer fails to load. The view
introduces no API request, control, storage key or write.

At 390 and 1200 px, verify grouping, exact visible text, clearing and lazy
loading through the actual synthetic inventory route. Cover a delayed
renderer crossing a reset and gather a negative control. Run the Library
flow suite, pinned UI checks, build, typechecks, web, adapter and MCP tests.
Compare screenshots against the start commit without changing the reference.
Record the expected chunk inventory changes. Later rounds migrate the
remaining catalog and reader views first, then imports, forum and comparison
panels, series and mirroring.
