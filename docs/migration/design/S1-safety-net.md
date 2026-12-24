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
| `/rhea/iris` | `src/pages/rhea/iris/[...entry].astro` | meta | Íris, React `ShaftActions` and `DriveAction` roots |
| `/rhea/iris/acervo` | `src/pages/rhea/iris/acervo/[...entry].astro` | meta | Íris Acervo via the shared Explorer |

## Route-by-state matrix

`E` existing assertion (smoke named), `G` gap (planned file named), `—` not applicable (reason in the notes). "Existing" means a smoke exercises the case today; it does not mean the case is covered at both widths.

Test files: `routes` = `tests/ui-routes-smoke.py` (R01), `states` = `tests/ui-states-smoke.py` (R02–R03), `mega` = `tests/ui-mega-smoke.py`, `acervo` = `tests/ui-acervo-smoke.py`, `catalog` = `tests/ui-catalog-smoke.py` (R03), `flows` = `tests/ui-flows-smoke.py` (R04), `iris` = `tests/ui-iris-smoke.py` and `upload` = `tests/ui-upload-smoke.py` (R05), `identity` = `tests/ui-identity-smoke.py` (R06), `shots` = `tests/ui-screenshots.py` (R07).

| Output | Direct entry and CSP | Empty | Loading | Error | Offline | Long names | Keyboard | 390 / 1200 | Missing capability | Account change |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | E routes | — (a) | — (a) | — (a) | — (a) | — (a) | — (a) | E routes | — (a) | — (a) |
| `/rhea` | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. E shots (selected states) | E identity (no account or session) | E identity (owner switch on the open page through the Drive refresh, late PUT, OAuth tabs) |
| `/rhea/arquivos` and fragments | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. E shots (selected states) | G direct missing-account entry | G direct switch on alias |
| `/rhea/gdrive` | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. E shots (selected states) | E identity (disconnected) | E identity (new listings on navigation) |
| `/rhea/iris/acervo` | E routes | E states | E states | E states | E states | E states | E smoke (states) | E routes, states. E shots (selected states) | E identity (disconnected) | E identity (Illusts/Shaft/Illusts on navigation) |
| `/rhea/mega` | E routes | E mega | E mega | E mega | E mega | E mega | E smoke (mega) | E routes, mega. E shots (selected states) | — (b) | — (b) |
| `/rhea/cloud` | E routes, acervo | — (c) | — (c) | — (c) | — (c) | — (c) | — (c) | E routes, acervo | — (c) | — (c) |
| `/rhea/acervo` | E routes | E acervo | E acervo | E acervo | E acervo | E acervo | E smoke (acervo) | E routes, acervo. E shots (selected states) | E partial acervo (denial) | G published actor switch |
| `/rhea/image-catalog` | E routes | E catalog | E catalog (listing) | E catalog | E catalog | E partial (catalog), G breadcrumb | E smoke (catalog) | E routes, catalog. E shots (selected states) | E partial catalog (403) | G catalog session switch |
| `/rhea/library` | E routes, flows; `#K` entry characterized as unfiltered (finding L1) | E flows | E flows | E flows | E flows (status) | E flows (catalog) | E smoke, G focus return | E flows, E shots (selected states) | G reader capability | G backend reader switch |
| `/rhea/iris` | E routes, iris | E iris | E iris | E iris | E iris (I1) | E iris | E smoke (iris) | E iris, E shots (selected states) | G provider capability | E identity (retained ZIP and local lessons after workspace switch) |

Notes: (a) the site root is a static page outside RHEA; the entry and initial captures apply. (b) MEGA uses a shared link without RHEA sign-in or capability. (c) `/rhea/cloud` only redirects; the destination is covered by `/rhea/acervo`.

### S1-R02 coverage at both widths

For the four updated rows, E routes refers to `tests/ui-routes-smoke.py` and E states to `tests/ui-states-smoke.py`. R03 extends the original 44 contexts to 48. Both Explorer pages start with an unconfigured session, then hold a disconnected reply on retry and check the transition. The shared view requires its actual query. Keyboard checks are smoke coverage only. Empty includes both the disconnected prompt and a connected folder with no items. A controlled refresh holds the listing until its loading message is visible, then renders a file and folder with 200-character unbroken names and checks the page width. Error includes a 404 and a successful manual retry. Offline requires Chromium to report a disconnected network and the page to show its connection message. Each scenario checks harness diagnostics.

The two workspace outputs also cover one 503 renewal and automatic retry, navigation order, the upload picker and Enter to switch views. The full Drive and Iris collection exercise keyboard selection of a shared view or Shaft through the explorer navigation. The collection opens Shaft below Illusts, then enters its Illusts child before exercising listings. See R06 for identity coverage.

### S1-R03 coverage at both widths

- MEGA uses encrypted synthetic nodes. The smoke checks initial chunk deferral, folder and file links, search, keyboard navigation, retry, empty and long names, and key containment through disconnect. Offline uses a disconnected abort at the mocked API boundary.
- Cloud preserves the query and fragment on redirect. Acervo checks English published content, pagination, disclosure by keyboard, held search, access errors and the organized fallback. Only GET is allowed. Filter history is E partial. Category and origin persist. The API receives the search text, but the application removes `collection-q` from history, so persistence is G.
- The catalog renders generated PNGs, review selection and folder navigation. Listing names fit. A 200-character folder name in the current breadcrumb overflows at both widths (G). The test reports its dimensions. Keyboard coverage exercises folder activation.
- The catalog checks incomplete model inputs and visible failure on a mocked model 404 after reference selection with `traitsSearch`. Real MediaPipe and ONNX inference and the traits action requiring analyzed output are G by scope. No model is downloaded.

### S1-R04 coverage at both widths

- `tests/ui-flows-smoke.py` uses the built Library page at 390×844 and 1200×900. Reader cases hold the initial response, distinguish missing configuration, disconnection and denied access, then exercise manual recovery from 503 and offline status. Enrollment uses synthetic inputs and checks field clearing. No live sessions.
- Catalog cases hold a history read, render an empty snapshot, refresh, search and filter two series including a 117-character title. Keyboard smoke covers history, step navigation and confirmation. Escape clears the staging dialog but focus returns to the body (G). Only the dark, reduced-motion posture is covered here.
- Audit corrections (S1-R04 audit): the rebuild progress gives the local and backup sides different receipt counts, so a panel that reads one list for both sides fails. `/rhea/library#K` is pinned to current behaviour: the letter in the fragment is cleared by the initial empty snapshot and the catalog opens unfiltered (finding L1, product). `src/rhea/library/collection-panel.mjs` has no importer and is absent from the build, so its `?letra=` entry is dormant and not covered.
- Separate flows exercise Requests, the staging dialog, topic mirror, waiting job cancellation and letter reconstruction. The latter checks a single approval, 429, reload, remaining wait and both completion counters. Staging and topic mirror check individual receipt IDs. These are client assertions with local responses. Actual remote writes, account changes, missing host capabilities and screenshot parity remain unverified.

### S1-R05 coverage

- Íris uses eight contexts per width. Separate initial, empty, error and offline (I1, “Failed to fetch”) states. The held response checks keyboard activation and focus. Open the collapsed gallery through its summary and check the shortened 200-character filename and full title. The startup check rejects model controls, hint controls and the model database. A disconnected local fixture handles the exact background status GET. No background job is started.
- A 20 + 20 page search preserves selection. Open the nested tag management summary to inspect follows. Drive and ZIP export remain disabled until permission is checked. The ZIP resumes during file two of three, with exact request order, names, null identification, bytes, CRC, history and completed reopen. The catalog lesson survives reload independently of the original filename. The retired editor no longer writes hint keys.
- Desktop uploads use separate batch and recovery contexts. The batch checks partial progress and manual retry. Recovery checks a disconnected queue, interrupted confirmation, status probe and one data transfer across reloads. The existing mobile smoke covers a disconnected queue and login recovery. Its coverage differs from the desktop scenarios.

### S1-R06 identity and storage

`tests/ui-identity-smoke.py` runs at 390 and 1200 px. The two identity columns describe observable session states. The status contract provides no general capability list. A disconnected Drive session, a denied collection and an unavailable catalog exercise distinct paths. The workspace test uses the explorer fragment. Direct entry through the arquivos alias remains a separate gap. Full Drive and Íris Acervo use mobile-drive on navigation. Library has one configured reader. Neither published actor selection nor provider privileges can be inferred from a workspace status response.

The D5 characterization deliberately reuses one browser tab. A completed queue row survives Drive logout for the same queue owner. B sees a different listing and no A rows, including after a late chunk response. The saved ZIP and ZIP activity remain visible after switching. The lesson and a seeded old hint remain in browser storage, while the gallery retains the original name. A filtered synthetic follow and pending MCP request remain stored. This describes browser continuity only. See [S1-R06](../log/S1-R06.md) for reproduction, scope and storage gaps.

## Cross-cutting behaviour

| Behaviour | Existing | Planned |
| --- | --- | --- |
| Upload queue, reload recovery | `rhea-mobile-smoke.py`, `ui-upload-smoke.py` | E 390 (mirrored mobile smoke: queue and reload) and E 1200 (progress, retry and the lost final reply). The lost final reply is proven at 1200 only. |
| MCP roles, activity, operations | `rhea-mobile-smoke.py`, `ui-identity-smoke.py` | E partial identity for retained MCP request and ZIP activity. G for switching MCP roles and operations between actors. |
| Library approval, wait, cancellation, receipts | `rhea-letter-rebuild-smoke.py`, `rhea-telegram-flow-smoke.py`, `ui-flows-smoke.py` | E flows at both widths |
| Íris pagination and ZIP resume | `iris-pagination-smoke.py`, `ui-iris-smoke.py` | E iris at both widths. Selection is checked through the panel count (`#iris-selection`), not only the checkbox (S1-R05 audit). |
| Catalog lessons and old hints | `ui-iris-smoke.py`, `ui-identity-smoke.py` | E both widths. Legacy hints seeded only in the identity characterization. No model migration is implied (R10). |
| Íris following list | `iris-pagination-smoke.py`, `ui-iris-smoke.py` | E partial in iris. Tag and cursor persist, but the provider allowlist filters synthetic origins when rebuilding the visible list. Positive redisplay is G in the new smoke. |
| Storage names, versions, keys | `tests/ui-storage-inventory.py`, `tests/support/golden/storage.json` | E for key structure with distinct `<actor>`, `<account>` and `<grant>` placeholders (S1-R06 audit). E for all seven observed databases, versions, stores, key paths, auto-increment flags and index definitions across 11 fresh contexts. E partial for Web Storage (provider choice, preview corrections and import cache remain G). |
| Screenshots and route metadata | `tests/ui-screenshots.py` | E 97 viewport captures, five equal frames each, plus two Cloud redirects. See MATRIX and cases() for the exact selection. |
| Chunk sizes and first-use requests | `scripts/ui-chunks.mjs`, `tests/ui-lazy.py` | E raw bytes, gzip 9, Brotli 11, SHA-256, literal dynamic imports, HTML references and 22 initial loads plus eight first uses. G positive Wasm startup and model inference (R6). |
| Console errors, CSP violations, unexpected requests | — | every new test, through the harness |

Dormant Cloud controls stay disconnected; no test reconnects them.

## Reproducing the R07.1 contract

Use Node 24, Python Playwright 1.63.0 and its Chromium headless shell revision 1243. Set `RHEA_DIST` to the absolute built directory. The screenshot manifest checks Playwright, Chromium, SHA-256 of the launched executable and SHA-256 of `fc-list | LC_ALL=C sort` before capturing. Use the recorded fonts, including paths. The default context requests reduced motion. Desktop /rhea also exercises no-preference with animations and transitions frozen in both cases. This checks the media preference without testing animation playback. Serious mode is a synthetic data-mode attribute probe, without a real settings interaction. The animated face is sampled 900 ms into a paused-clock run before random blinks or glances. The two test-only will-change promotions and reasons are listed in the manifest.

From apps/web, run `python3 tests/ui-screenshots.py`, `node scripts/ui-chunks.mjs`, `python3 tests/ui-lazy.py` and `python3 tests/ui-storage-inventory.py`. To retain expected images, copy each verified `test-results/screenshots/<name>.png` as `<sha256>.png` in a separate directory using routes.json. Pass that directory via `--expected-dir` to emit expected, observed and absolute RGB difference PNGs in the output diff directory. Use a fresh output for each campaign. A noise run produces only observations. A deliberate refresh requires respectively `RHEA_UPDATE_SCREENSHOTS=1`, `RHEA_UPDATE_CHUNKS=1` or `RHEA_UPDATE_GOLDEN=1` on the corresponding verifier. Review changes separately.

The shared explorer fixture models the full Drive root and the canonical Illusts/Shaft/Illusts hierarchy. Íris Acervo discovers Illusts and enters Shaft then its Illusts child. The normal full Drive listing starts at root and keyboard selection opens the shared view.

## Harness contract (`tests/support/rhea_harness.py`)

- Serves `dist` on `127.0.0.1` with the same paths as the build output.
- Reads the API prefix, header prefix and storage prefix from `src/rhea/host.mjs`, as the existing smokes do.
- Routes the synthetic host API from `tests/support/fixtures/`. Only fields that exist in the current status response are used; a missing field stays missing.
- Page-level network containment: any page request to a host other than the local server fails the scenario, unless it matches an explicit mock (MEGA API, MediaPipe model). Mocks never reach the real hosts. Browser launch flags disable background services and proxy use and deny external name resolution. The harness observes page requests, not every process socket.
- Deterministic context: fixed clock, locale `pt-BR`, time zone `America/Campo_Grande`, reduced motion selectable, 390×844 and 1200×900 viewports.
- Collects console errors, page errors, cross-navigation `securitypolicyviolation` events, every request and failed requests matched against one-use URL/error declarations; a scenario fails on any unexpected entry.
- Each scenario gets a fresh browser context, so storage never leaks between scenarios.

## Rules

- Python Playwright only; no new npm dependency.
- The four mirrored smokes (`rhea-letter-rebuild`, `rhea-library-flow`, `rhea-mobile`, `rhea-telegram-flow`) are not edited. New files under `tests/support/` are outside the mirror manifest.
- Synthetic data only. No real hostnames, IDs or accounts.
- For R03, record application or missing-field gaps and continue. Stop on harness limitations.

## S2-R01 — authoritative CI reference (A1)

The local S1 environment is no longer authoritative. Use the Linux amd64 container on ubuntu-24.04, mcr.microsoft.com/playwright/python:v1.63.0-noble@sha256:72bd171a9ffc2b4b59532aaa6210e21014d07093120dc25528870c0b840da1f0. Node 24.24.0, npm 11.21.3, Python 3.12.3, Python Playwright 1.63.0.

- Chromium headless shell 153.0.8010.12
- Executable SHA-256 ded93a9c9a53a1ae040f08124badcca95c938e9d5015ff340c3b5538c41bf39e
- Sorted fc-list SHA-256 25521a442b49645463c3e837845b51df7df8d8657292fb961afc2e9ba00b164e

[Reference run](https://github.com/indiolibanes/RHEA/actions/runs/49302938314). Use the UI safety net update_screenshots input only for an approved complete refresh. Inspect the candidate artifact and compare routes, environment and images. Commit the exact manifest on its own with a reason and run URL. The job has no write access. Normal checks verify the committed manifest and upload the observed routes with `status.json`, which records the phase reached (launch, environment, self-check, capture, report, compare, done), the captured states, the changed states, the outcome and the error. `routes.json` exists only after all 99 rows were captured in a full CI run. A local diagnostic run with `--noise --filter` writes a subset with the two redirects and marks the outcome as `noise`. Keep that output separate from normal evidence. Failure artifacts last 14 days.

### Negative controls (F1)

The `probe` input of the workflow (`css`, `chunk`, `title`, `lazy`) runs `tests/support/probe_verdict.py mutate`, which copies the build under `$RUNNER_TEMP`, applies one change, refuses a target inside the checkout and records the digest of both trees and the single changed file in `probe-build.json`. The checks then run as usual and save `chunks.log`, `lazy.log` and `screenshots/status.json`. `probe_verdict.py judge` reads every step outcome and that evidence and writes `probe-verdict.json`:

| Probe | Must fail, for this reason | Must pass |
| --- | --- | --- |
| css | chunks: only the Library stylesheet; screenshots: exactly the two `rhea-library--disconnected` states, with expected, observed and difference PNGs | lazy |
| chunk | chunks: only the embedding chunk | lazy, screenshots |
| title | screenshots: exactly the eight Library rows, differing only by the `Probe - ` title prefix | chunks, lazy |
| lazy | chunks: eager embedding import on `/rhea/iris`; lazy: one initial embedding request on `/rhea/iris` | screenshots |

Contract since S2-R01.2:

- Outcomes: `judge` needs exactly `ci`, `test`, `build`, `typecheck`, `suites`, `mutate`, `chunks`, `lazy` and `screenshots`, plus `control` for css and only for css, each once, as `step=value` with a GitHub outcome. Missing, duplicate, unknown or malformed items make the run inconclusive.
- Build record: the probe it names, exactly one changed file of the kind that probe may change, two different SHA-256 tree digests, distinct source and target, and a `commit` field. When `GITHUB_SHA` is set (in CI) it must be a 40-character commit SHA and the record must name exactly that commit; a set but empty value is an error. Without `GITHUB_SHA` (a local run or a replay of saved evidence) `commit` may be null or a well-formed SHA, which is then not compared.
- Logs: a diagnostic is an unindented exception header printed by Node or Python, including a bare `Error` or `AssertionError` when the exception has no message; source excerpts, carets, stack frames, assertion diffs and object dumps are not counted. A failing check must hold exactly one diagnostic, matching its expected reason in full, and no passing summary; a passing check must show its passing summary and no diagnostic. The chunk mismatch must name exactly the changed asset.
- Screenshots: `status.json` and `routes.json` must be valid objects with the expected field types; the routes must have exactly the reference keys; `status.captured` must list them; the changed rows are recomputed over every row and must equal both `status.changed` and the probe's set. A failing check must have stopped at `compare` with a visual mismatch; a passing one at `done/passed` with no change.
- The Library rows of the reference must be exactly the eight contract keys `rhea-library--{approval,catalog-L1,disconnected,waiting}--{390,1200}--floresta`, defined in the classifier independently of the documents it evaluates.
- title: the changed rows are exactly those eight; each equals its reference row with `Probe - ` prepended once to the title; every other row equals the reference.
- css: exactly `rhea-library--disconnected--390--floresta` and `rhea-library--disconnected--1200--floresta` change, only in `sha256`; both the reference and the observed `sha256` must be 64 lowercase hexadecimal characters. Each of the six PNGs is decoded with the standard library (signature, CRC, IHDR, IEND, 8-bit RGB or RGBA, all five filters) and must have the row's size; expected and observed must always hash to the reference and observed rows; the difference must equal the absolute RGB difference with opaque alpha, as `write_diffs` draws it. The verdict records the number of changed pixels per state.

`detected` (exit 0) needs all of this and exactly the expected failures. `escaped` (exit 1) needs all preconditions, a valid record and every check passing with passing evidence. Anything else is `inconclusive` (exit 1); an unrelated check failure is inconclusive, not an escape. `judge` removes an earlier verdict first and always writes a new one when the destination is writable; a programming error is recorded as inconclusive with exit 2; an unwritable destination fails the step. A probe run stays red in every case; read the verdict artifact or the job summary, never the colour. `tests/probe-verdict-test.py` covers the classifier offline on every run. Probes and reference updates are only available through a manual dispatch, which GitHub accepts once the workflow is on the default branch.

### Remaining product observation and local paths

A2 (product): the ↗ character in the MEGA folder button can render as a colour emoji, widen the button and wrap the adjacent disconnect action at 390 px. Revisit the text presentation selector or an SVG in the MEGA stage. No UI change in this round.

A3: ui-chunks.mjs resolves the default dist relative to its own module, like the Python harness. An explicit RHEA_DIST still selects a different build. Keep setting it for ui-lazy.py.

### Raster-only alternates and review-only chunk candidates (2026-12-24)

The exact visual reference is still the source of truth: no pixel threshold, mask, fuzzy
comparison, retries based on screenshot hashes, or automatic reference approval. Five
complete Iris screenshots from the pinned Chromium runner have an explicitly reviewed
alternate PNG digest in `rasterVariants`. Each alternate is tied to the canonical digest,
route metadata, renderer environment and promotion notes. All five measured frames must
still be byte-identical. A single fixed, recorded setup capture precedes the desktop Iris
long-state measurements because the first compositor frame may contain an unfinished
transfer-dock tile. The unfinished PNG is not an accepted alternate. The normal report
records the actual observed digest and `accepted_raster_variants`; the probe classifier
independently checks this decision and the actual PNG when a variant was used.
An unreviewed digest or any route/metadata difference still fails.

After a full approved visual refresh, check every retained alternate against the new
canonical digest and metadata. Raw candidate manifests intentionally do not inherit or
automatically bless alternates; reattach only evidence-backed variants after review.
Treat a stale canonical binding as an invalid reference, never as a pass.

On an ordinary chunk mismatch, CI writes `test-results/chunks-candidate.json` after the
structural/lazy import invariants pass and before exact comparison. It is included in
the failure artifact, never written over the committed reference. No candidate is
generated for negative-control probes. Inspect byte sizes, route lists, dynamic edges
and SHA-256 changes; only then commit an exact replacement in a separate reference
commit. Local equivalent (run from apps/web, with Node 24.24.0):
```sh
ASTRO_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 RHEA_MEGA_EXPLORER=1 npm run build
mkdir -p test-results
node scripts/ui-chunks.mjs --candidate test-results/chunks-candidate.json
```
An intentional mismatch still exits nonzero. Use a fresh candidate filename on each
run. Do not promote a candidate from a failing structural check or probe.
