# S1 — UI safety net: design note

Stage 1 adds tests and test infrastructure for the current interface. It changes no application code, no mirrored file and no CI job in round 1. Paths are relative to `apps/web` unless stated.

## Outputs

`npm run build` emits 11 HTML outputs: ten RHEA routes and the site root.

| Output | Template | CSP | Notes |
| --- | --- | --- | --- |
| `/` | `src/pages/index.astro` | none in HTML; `dist/_headers` sets `frame-ancestors 'none'` for `/*` | Not a RHEA route |
| `/rhea` | `src/pages/rhea/[...preview].astro` | meta; adds `media-src 'self' blob:` | Workspace |
| `/rhea/arquivos` | same template | same | Workspace, files view |
| `/rhea/gdrive` | `src/pages/rhea/gdrive/[...entry].astro` | meta | Drive explorer |
| `/rhea/mega` | `src/pages/rhea/mega/[...entry].astro` | meta; `connect-src` adds the MEGA API | Shared folder by link |
| `/rhea/cloud` | `src/pages/rhea/cloud/[...entry].astro` | meta | Redirects to `/rhea/acervo/` keeping query and hash |
| `/rhea/acervo` | `src/pages/rhea/acervo/[...entry].astro` | meta | Published collection, organized fallback |
| `/rhea/image-catalog` | `src/pages/rhea/image-catalog/[...entry].astro` | meta; `connect-src` adds the MediaPipe model | Catalog |
| `/rhea/library` | `src/pages/rhea/library/[...entry].astro` | meta | Telegram Library |
| `/rhea/iris` | `src/pages/rhea/iris/[...entry].astro` | meta | Íris, React `ShaftActions` root |
| `/rhea/iris/acervo` | `src/pages/rhea/iris/acervo/[...entry].astro` | meta | Íris Acervo via the shared Explorer |

## Route-by-state matrix

`E` existing assertion (smoke named), `G` gap (planned file named), `—` not applicable (reason in the notes). "Existing" means a smoke exercises the case today; it does not mean the case is covered at both widths.

Planned files: `routes` = `tests/ui-routes-smoke.py` (R01), `states` = `tests/ui-states-smoke.py` (R02–R03), `flows` = `tests/ui-flows-smoke.py` (R04–R05), `identity` = `tests/ui-identity-smoke.py` (R06), `shots` = `tests/ui-screenshots.py` (R07).

| Output | Direct entry and CSP | Empty | Loading | Error | Offline | Long names | Keyboard | 390 / 1200 | Missing capability | Account change |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | G routes | — (a) | — (a) | — (a) | — (a) | — (a) | — (a) | G routes | — (a) | — (a) |
| `/rhea` | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. G shots | G identity | G identity |
| `/rhea/arquivos` and fragments | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. G shots | G identity | G identity |
| `/rhea/gdrive` | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. G shots | G identity | G identity |
| `/rhea/iris/acervo` | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. G shots | G identity | G identity |
| `/rhea/mega` | G routes | G states | G states | E invalid link (`rhea-mobile-smoke.py`) | G states | G states | G states | E 390 (`rhea-mobile-smoke.py`); G 1200 | — (b) | — (b) |
| `/rhea/cloud` | G routes (redirect keeps query and hash) | — (c) | — (c) | — (c) | — (c) | — (c) | — (c) | G routes | — (c) | — (c) |
| `/rhea/acervo` | G routes | G states | G states | G states (denied) | G states | G states | G states | E isolated (`convergence/testing/collection-browser.py`) | G identity | G identity |
| `/rhea/image-catalog` | G routes | G states | G states (model) | G states | G states | G states | G states | G routes, shots | G identity | G identity |
| `/rhea/library` | G routes | E (`rhea-library-flow-smoke.py`) | G states | E (`rhea-telegram-flow-smoke.py`) | G states | G states | G states | G routes, shots | G identity | G identity |
| `/rhea/iris` | G routes | G states | G states | G states | G states | G states | G states | E (`iris-shaft-actions-smoke.py`) | G identity | G identity |

Notes: (a) the site root is a static page outside RHEA; only the route test applies. (b) MEGA uses a shared link without RHEA sign-in or capability. (c) `/rhea/cloud` only redirects; the destination is covered by `/rhea/acervo`.

### S1-R02 coverage at both widths

For the four updated rows, E routes refers to `tests/ui-routes-smoke.py` and E states to `tests/ui-states-smoke.py`. R03 extends the original 44 contexts to 48. Both Explorer pages start with an unconfigured session, then hold a disconnected reply on retry and check the transition. The shared view requires its actual query. Keyboard checks are smoke coverage only. Empty includes both the disconnected prompt and a connected folder with no items. A controlled refresh holds the listing until its loading message is visible, then renders a file and folder with 200-character unbroken names and checks the page width. Error includes a 404 and a successful manual retry. Offline requires Chromium to report a disconnected network and the page to show its connection message. Each scenario checks harness diagnostics.

The two workspace outputs also cover one 503 renewal and automatic retry, navigation order, the upload picker and Enter to switch views. The full Drive and Iris collection exercise keyboard selection of a shared view or Shaft through the explorer navigation. The collection opens Shaft below Illusts before exercising listings. Screenshots and identity behavior remain separate gaps.

## Cross-cutting behaviour

| Behaviour | Existing | Planned |
| --- | --- | --- |
| Upload queue, reload recovery | `rhea-mobile-smoke.py` | flows (both widths) |
| MCP roles, activity, operations | `rhea-mobile-smoke.py` | states, identity |
| Library approval, wait, cancellation, receipts | `rhea-letter-rebuild-smoke.py`, `rhea-telegram-flow-smoke.py` | flows |
| Íris pagination and ZIP resume | `iris-pagination-smoke.py` | flows |
| Corrections and lessons survive reload | — | flows |
| Storage names, versions, keys | — | `tests/ui-storage-inventory.py` and `tests/support/golden/storage.json` (R06) |
| Chunk sizes and first-use requests | — | `scripts/ui-chunks.mjs` (R07) |
| Console errors, CSP violations, unexpected requests | — | every new test, through the harness |

Dormant Cloud controls stay disconnected; no test reconnects them.

## Harness contract (`tests/support/rhea_harness.py`)

- Serves `dist` on `127.0.0.1` with the same paths as the build output.
- Reads the API prefix, header prefix and storage prefix from `src/rhea/host.mjs`, as the existing smokes do.
- Routes the synthetic host API from `tests/support/fixtures/`. Only fields that exist in the current status response are used; a missing field stays missing.
- Network containment: any request to a host other than the local server fails the scenario, unless it matches an explicit mock (MEGA API, MediaPipe model). Mocks never reach the real hosts.
- Deterministic context: fixed clock, locale `pt-BR`, time zone `America/Campo_Grande`, reduced motion selectable, 390×844 and 1200×900 viewports.
- Collects console errors, page errors, cross-navigation `securitypolicyviolation` events, every request and failed requests matched against one-use URL/error declarations; a scenario fails on any unexpected entry.
- Each scenario gets a fresh browser context, so storage never leaks between scenarios.

## Rules

- Python Playwright only; no new npm dependency.
- The four mirrored smokes (`rhea-letter-rebuild`, `rhea-library-flow`, `rhea-mobile`, `rhea-telegram-flow`) are not edited. New files under `tests/support/` are outside the mirror manifest.
- Synthetic data only. No real hostnames, IDs or accounts.
- A check that would need an application change is recorded as a finding and the round stops.
