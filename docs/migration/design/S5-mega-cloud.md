# S5 — MEGA and Cloud contracts

Astro owns both route entry points. Preserve the host visibility checks,
stylesheet order, navigation, headings, accessibility labels and settings
initialization.

## Shared MEGA folders

- `/rhea/mega/` opens a shared folder in consultation mode. The Astro form
  remains responsible for the link field, native submit, cancel and messages.
  The browser owns the current request, folder path, search and visible count.
- Accept the same complete HTTPS MEGA folder links, including the supported
  legacy spelling. A valid submit imports `megajs` on demand. The only remote
  connection is the existing MEGA gateway with omitted credentials, rejected
  redirects and no referrer. Retain the current 20-second timeout and abort.
- Keep the normalized share link in memory. It can appear in the explicit
  external opening links on this page. It must stay out of request URLs and
  bodies, browser navigation, storage, logs or the host API. Cancel,
  disconnect and pagehide clear the field, opening links, results and path.
  An old response must leave the current request or disconnected form intact.
- Preserve folders-first sorting, accent-insensitive search and pages of
  50. Opening a folder focuses its heading. Loading more focuses the first
  newly displayed action when one exists. Return focus to the link field
  after user-initiated cancellation or disconnect. Keep native buttons and
  links, text-only file names, and the breadcrumb current-location state.
- The synthetic matrix covers valid and invalid links, held and offline
  reads, reconnects, empty and long names, and keyboard navigation at 390
  and 1200 px. Capture the existing MEGA states before refactoring. Extend
  the browser checks for pagination, cancellation and removal of share links
  from the DOM on pagehide. The colour-emoji rendering observation from S1
  remains outside this parity refactor.

## Cloud redirect and organized fallback

- `/rhea/cloud/` replaces its history entry with `/rhea/acervo/`, carrying
  the search and fragment unchanged. Retain the static fallback link and
  canonical Acervo URL. Existing route and screenshot tests cover both
  widths and redirects.
- The published view owns its access result and activates the hidden
  organized catalog only when its existing fallback condition is met.
  Keep the form, live status, topic link, list and load-more button under
  their current IDs. Preserve `topico`, `letra` and the query/fragment
  `consulta` inputs; topic changes use history replacement.
- The active fallback reads organized topics and entries through the
  existing cloud client. Retain the archive source and organized-role
  filters, query fan-out, cursors, retries, abort and stale-response
  guards. Preserve access and partial-result feedback. Titles, names and
  captions render as text. Opening a series, episode or other item uses
  the existing link from an authorized occurrence.
- The results preserve native series and season disclosures, their expanded
  keys across pagination, and the unclassified group. A fresh search clears
  results and disclosure state. Use the same grouping and formatting
  functions for the React view. Cover published success, protection,
  loading, paging, keyboard disclosures and the organized fallback with
  synthetic fixtures.
- `cloud/browser.mjs` is separate from the Drive-owned
  `cloud-browser.mjs`. No current route or static import loads the legacy
  browser in repository source. Its view/write flags, transfer helpers and
  existing host-derived `-cloud` storage key remain documented and callable
  by existing consumers. Keep legacy actions disconnected from the live
  routes. The Private mirror and other external consumers require separate
  review before any removal.
