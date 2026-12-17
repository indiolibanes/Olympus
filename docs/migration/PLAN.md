# RHEA: migration of the web interface to React and TypeScript

Plan written in step 0 (audit) on 13 December 2026. Base: `main` at `b7fa8c5` (merge of PR #219).
Executor: Astra. Auditor and fixer: Claude. Independent reviewer: a second agent (Gemini or another account).
The method follows the one already proven in another repository of the owner; this plan is self-contained and RHEA depends on no other project.

## 1. Baseline on `b7fa8c5`

The [independent audit](audit/S0.md) reproduced R01 (Node 22.23.5) on Node 24.24.0. Paths below are relative to `apps/web` unless specified.

| Check | Result |
| --- | --- |
| Web install and tests | `npm ci`, then `npm test` — 620 passed, one native HTMLRewriter skip, zero failures |
| Build and types | `npm run build` — Astro 7.3.1, 11 static outputs. `npm run typecheck:iris` passed for Iris only |
| Adapter | Install its dependencies in `telegram-mtproto`, then `npm test` — 260 passed |
| MCP | `node --test apps/mcp/tests/rhea-mcp.test.mjs` from repository root — one passed |
| Browser | All seven `tests/*.py` smokes passed locally with Playwright and headless Chromium 158.0.8127.0, including ZIP resume after 150 of 160 entries |

**Adapter repeatability.** Full adapter runs on `b7fa8c5` passed 259, 260, 258 and 259 of 260. The Opus review (see [S0-R04](log/S0-R04.md)) showed that the `rebuild-dual.test.mjs:401` failure is a test race: the status request arrives while the hosting copy still holds the lane after its last send, and the adapter correctly answers `busy`. The `inventory-crash.test.mjs:95,124,195` failures remain unexplained; the leading hypothesis is that crash failpoints count root commits and contention adds transient commits. Both are handled in a separate `fix/mtproto-test-determinism` branch, without retries or weaker assertions, and its status is part of the S1 exit gate.

The inventory covers 49 DOM-related MJS modules, 18 Astro files and one existing React root. No innerHTML, insertAdjacentHTML or outerHTML matches were found in the two source trees or either public script. Private parity, visual comparison, live Cloudflare Access, Google OAuth, remote D1, Telegram and device QA remain unverified. The separate collection demo was inspected only.

## 2. Findings that shape the plan

1. **Mirror.** `ui-mirror.json` includes src/rhea, src/pages/rhea, public/rhea-ui and four smokes (mobile, Library flow, letter rebuild and Telegram flow). The SHA-256 verifier `scripts/verify-ui-mirror.mjs` becomes `scripts/verify-rhea-mirror.mjs` on the host. Recursive coverage already includes TSX. Check installed dependencies separately. Test-only changes may leave the mirror unchanged. Actual Private deployment remains unverified.
2. **Host ownership.** Preserve host.mjs, host-site.ts, access-gate.mjs, deployment.mjs, drive-files.mjs, image-catalog-drive.mjs, character-reference.mjs and the entire mcp/ subtree under src/rhea. The UI file mcp-panel.mjs remains in scope.
3. **Shared imports.** The audit found 35 distinct static `from` targets under src/rhea from functions and telegram-mtproto, including server modules. No matching direct import was found in convergence. Keep shared MJS contracts such as library/telegram-contract, library/organization-contract, cloud/contract and operations/contract. Check transitive imports and both adapter Dockerfiles. Verify JSDoc or sibling .d.mts resolution using iris/shaft-index.d.mts as a precedent.
4. **Mixed logic and rendering.** Characterize publication planning, archive grouping, Drive selection and organization preparation before extraction. The respective panels library/anime-enrichment-panel, iris/panel, gdrive/browser and library/organization-panel contain 2,199, 1,437, 1,319 and 874 lines. Preserve behavior and record the S2 extraction scope under D2.
5. **Astro and CSP.** Nine templates emit ten RHEA routes. The site root is the eleventh output. The Iris page imports ShaftActions.tsx, which calls createRoot. Capture the effective policy for each output, including generated SHA-256 hashes, blob media, MEGA connectivity, model connections, WASM and Iris image sources. Compare allowed resources and hash validity across builds. Preserve the existing page-specific exceptions.
6. **Storage.** Eight IndexedDB opens use version 1. The 34 Web Storage references in src/rhea and the public appearance script include host-derived, literal and legacy keys. Inventory actual strings, indexes, key paths, fallback order, Web Locks and channels. Preserve ZIP job state, learned data, corrections, queue IDs and keys such as `rhea-mcp-request`, `rhea.animeProvider` and `relay.appearance.v2`. See [the storage and identity inventory](audit/S0.md#browser-boundaries).
7. **Lazy loading.** The solar-scene chunk measured 556,824 bytes. Three, MediaPipe, ONNX and megajs sit behind dynamic imports. fflate is declared but no direct UI import was found. Measure emitted artifacts and first-use network requests before setting budgets.
8. **Existing coverage.** Mobile already exercises uploads, MEGA, MCP, activity and operations. Shaft actions reaches Iris Acervo. The repository workflow `.github/workflows/gemini-mcp.yml` runs mobile and both Iris scripts plus an isolated published collection demo. Library flow, letter rebuild, Telegram flow and mirror panel also pass locally. Track CI coverage, harness coverage and built-page assertions separately.
9. **Android.** AlphaWorkspace resolves hosted paths and fragments. NativeModuleActivity and NativeDriveActivity also have native flows. Report device behavior as unverified until tested on hardware.
10. **Branch selection.** R02 saw 167 remote branches excluding symbolic HEAD, 22 outside main by ancestry. Squash merges limit that signal. Fetch again at handoff. Keep Foundation IV and other feature checkpoints separate.
11. **Identity and capabilities.** Drive links are actor-keyed and full Drive uses the verified subject and link. `RHEA_FULL_DRIVE_OWNER_SUB` appears in documentation without an executable check in this tree. Verify Private independently. Catalog and published collection use distinct owner gates. Mobile character lookup follows the Drive session. Danbooru credentials have subject bindings. The scheduled archive, Telegram reader and convergence worker use configured identities. MCP supports roles and actor-scoped grants. D1 lacks one uniform account boundary. Local ZIP, lessons, tags and some activity can outlive login. Current status exposes selected flags and account information without a general membership contract. Preserve server checks, represent missing capabilities as unknown and never infer owner privileges from a connected account. See [the full inventory](audit/S0.md#server-and-service-boundaries).
12. **Node.** Use Node 24 for CI parity, record the exact version in every log and distinguish the package minimum of 22.12.0 from the tested baseline.

## 3. Scope

**In scope.** Migrate view behavior to strict TypeScript and React. Keep route entry points, existing React roots and DOM adapters under integration review. Preserve the Astro shell subject to D4. Review public scripts for startup order and CSP before moving them.

**Out:** Pages Functions, `mcp-gateway`, `telegram-mtproto`, `telegram-worker`, `convergence`, `apps/mcp`, the Android app, the host-owned files of finding 2, shared contracts of finding 3, new features, redesign, new languages. TypeScript on the server is a possible later programme.

**Must not change:** URLs and routes; the `host.mjs` contract and API paths under the host prefix; request headers; browser storage names, keys and schema versions; CSS class names and the look (Floresta, Terra, Marfim, serious mode, reduced motion, contrast); CSP and headers; lazy chunks; accessibility behaviour; the mirror manifest's meaning (only its file list may grow); the existing owner checks (they move only in the multi-account programme); the 18 `src/rhea` paths copied by `telegram-mtproto/deploy/Dockerfile` and `Dockerfile.railway`, whose transitive imports must stay within that list; the four mirrored smokes listed in `ui-mirror.json` (new tests go in new files and `tests/support/`).

**Stack:** `react` 19.3.1, `react-dom` 19.3.1, `typescript` 5.9.3 (`tsc --noEmit`), Astro 7.3.1 as shell and bundler. No router, state, form or UI library without owner approval.

## 4. Stages

One branch and one pull request per stage. The next stage starts only after audit, independent review and the owner's merge. Follow the current AGENTS.md freeze. Section 8 proposes how to handle shared files under D2.

| Stage | Branch | Content | Exit criteria |
| --- | --- | --- | --- |
| 1 | `chore/ui-safety-net` | Local synthetic preview, route and state matrix below, screenshots at 390 and 1200 px, console and CSP checks, chunk and storage inventories | Repeatable checks on the current interface, audited. Under D6 the CI gate moved to stage 2. |
| 2 | `feat/react-foundation` | Strict interface tsconfig and CI, mount helper, LegacyMount, shared types, typed adapter for available status fields, storage helper preserving keys, tested extraction with named scope | The stage 1 checks run in CI with failure artifacts and a reproducible screenshot environment (D6); `fix/mtproto-test-determinism` merged or its open failures listed; same behavior, mirror and dependency rehearsal per D1, verify TSX coverage and document any gaps |
| 3 | `feat/react-shell` | Workspace shell: header, tabs, lamps and face, appearance settings, upload abyss, operations center, activity log, MCP panel and assistant connection | Screenshots match the baseline; reduced motion and serious mode intact |
| 4 | `feat/react-drive` | Drive browser and explorer, Meu Drive, upload queue and panel, file icons, OAuth tab sync | Upload IDs, retries and name conflicts behave as before |
| 5 | `feat/react-mega-cloud` | MEGA, Cloud redirect, organized catalog fallback and legacy Cloud consumer review | MEGA key never leaves the browser; view-only and write modes unchanged |
| 6 | `feat/react-image-catalog` | Image catalog, tagger, character references, Acervo pages | MediaPipe and ONNX chunks still lazy; `connect-src` unchanged |
| 7 | `feat/react-library-catalog` | Telegram Library: history, topics, catalog, imports, series, forum panel | Synthetic Library flow identical; no write reachable without approval |
| 8 | `feat/react-library-rebuild` | Organization panel, letter rebuild, rebuild activity, solar progress and scene, anime enrichment | Approval gates, receipts, waits and cancellation preserved and tested; `three` chunk still lazy |
| 9 | `feat/react-iris` | Íris: discovery, naming, learning, Shaft index, ZIP checkpoints | IndexedDB checkpoints from `main` resume on the branch; lessons survive |
| 10 | `chore/react-cleanup` | Remove verified unused legacy files, update README, `MIRROR.md`, `GEMINI.md`, `AGENTS.md` and docs | Final audit; Private mirror checked under D1 |

### Primary file assignments

Each path has one primary stage. S1 testing, S2 extraction and S10 cleanup are cross-cutting. Retained shells and existing React roots require integration checks. Paths start at `src/rhea/`, except `pages/` for `src/pages/rhea/`. Reconcile additions and removals against the actual start commit of each stage.

| Primary stage | Files | Inventory |
| --- | ---: | --- |
| S3 | 14 | `BrandIcon.astro`, `RheaFace.astro`, `UploadAbyss.astro`, `activity/ActivityLog.astro`, `activity/iris-drive.mjs`, `activity/journal.mjs`, `activity/panel.mjs`, `assistant-connect.mjs`, `lamps.mjs`, `mcp-panel.mjs`, `operations/OperationsCenter.astro`, `operations/center.mjs`, `rhea.mjs`, `pages/[...preview].astro` |
| S4 | 9 | `cloud-browser.mjs`, `explorer.mjs`, `file-icons.mjs`, `gdrive/Explorer.astro`, `gdrive/browser.mjs`, `oauth-tab-sync.mjs`, `tools.mjs`, `upload-panel.mjs`, `pages/gdrive/[...entry].astro` |
| S5 | 9 | `cloud/browser.mjs`, `cloud/catalog-browser.mjs`, `cloud/icons.mjs`, `cloud/organized-view.mjs`, `cloud/sink.mjs`, `cloud/view.mjs`, `mega/explorer.mjs`, `pages/mega/[...entry].astro`, `pages/cloud/[...entry].astro` |
| S6 | 9 | `character-reference-panel.mjs`, `cloud/PublishedCollection.astro`, `cloud/published-collection.mjs`, `image-catalog-panel.mjs`, `image-catalog-tagger.mjs`, `image-fingerprint.mjs`, `pages/acervo/[...entry].astro`, `pages/image-catalog/[...entry].astro`, `pages/iris/acervo/[...entry].astro` |
| S7 | 14 | `library/TelegramLibrary.astro`, `library/anime-metadata-panel.mjs`, `library/catalog-import-panel.mjs`, `library/collection-panel.mjs`, `library/episode-audit-view.mjs`, `library/forum-panel.mjs`, `library/library-flow.mjs`, `library/mirror-panel.mjs`, `library/mtproto-panel.mjs`, `library/preview.mjs`, `library/recorded-audit-panel.mjs`, `library/series-library-panel.mjs`, `library/telegram-panel.mjs`, `pages/library/[...entry].astro` |
| S8 | 7 | `library/AnimeEnrichment.astro`, `library/anime-enrichment-panel.mjs`, `library/operation-view.mjs`, `library/organization-panel.mjs`, `library/rebuild-activity.mjs`, `library/solar-progress.mjs`, `library/solar-scene.mjs` |
| S9 | 6 | `iris/ShaftActions.tsx`, `iris/engine.mjs`, `iris/following.mjs`, `iris/panel.mjs`, `iris/shaft-index.mjs`, `pages/iris/[...entry].astro` |

S3 also checks public/rhea-ui/combo.js and settings.js before first paint. S3 owns upload markup and S4 owns behavior, including upload-queue and upload-scene tests. cloud-browser.mjs calls mobile-drive. Check the separate cloud/browser.mjs for external consumers before any removal. No current source import was identified. Keep dormant controls disconnected. S6 composes the S5 fallback and reuses S4 Explorer for Iris Acervo. Test S6 canvas helpers with earlier consumers. S7 supplies episode-audit-view to S8. Include letter-rebuild logic in S8 tests and ZIP persistence in S9. Refresh the Iris baseline before S9 if main has advanced.

### S1 route and state matrix

| Paths | Required checks beyond shared shell behavior |
| --- | --- |
| `/rhea`, `/rhea/arquivos` | Direct entry, fragments, upload recovery, explorer, MCP roles, assistant, activity and operations |
| `/rhea/gdrive`, `/rhea/iris/acervo` | Shared Explorer, disconnected and changed accounts, selection and history |
| `/rhea/mega` | Folder flow, invalid input, key handling and allowed network destinations |
| `/rhea/cloud`, `/rhea/acervo` | Redirect with query and fragment, published mode, organized fallback and denied access |
| `/rhea/image-catalog` | Availability, reference lookup, model loading and errors |
| `/rhea/library` | Preview, enrollment, forum, mirror, catalog, approval, wait, cancellation and receipts |
| `/rhea/iris` | Discovery, following, pagination, lessons, Shaft, ZIP interruption and resume |

Use synthetic local fixtures with no live writes. For each applicable view record existing assertions, gaps, empty/loading/error/offline states, long names, keyboard behavior, appearance, motion and both viewport widths. Record reasons for inapplicable cases. Exercise absent status fields and account changes without inventing host capabilities. Document existing isolation gaps separately from parity checks. S1 adds tests and supporting infrastructure only.

## 5. Method

- **Safety net before rewrite.** Nothing is migrated until every view has a browser test and a screenshot baseline.
- **Design note before code.** Each stage from 3 on starts with `docs/migration/design/S<n>-<area>.md`: the DOM contract, events, storage keys, API calls and error states of every view in the stage.
- **State inventory.** List the visual states of the stage (empty, loading, error, offline, long names, 390 px) and capture each one.
- **Two-tree comparison.** Build `main` and the branch side by side with the same fixtures, clock, fonts, locale and time zone; compare screenshots and route dumps. Record every difference and its reason.
- **Mutation checks on guards.** For each approval gate, revision guard or containment check touched by a stage, remove it in a disposable worktree and confirm a test fails.
- **Independent review before merge.** The auditor fixes; a second reviewer who did not write the code verifies; the owner merges.
- **Git wins** over `STATE.md`, and a hotfix outside the plan gets its own log (`PE-<n>.md`).

## 6. Log and handoff protocol

While step 0 remains open, use `docs/react-migration-plan` and stop before S1. After owner decisions and merge, use the stage branch. To find the active stage from a new account: fetch all branches and take the stage branch from section 4 that is not merged and has the newest `STATE.md`; if none exists, the next stage starts from `main`.

- `docs/migration/PLAN.md`: this document.
- `docs/migration/STATE.md`: the only source of "where we are".
- `docs/migration/log/S<stage>-R<round>.md`: one log per round.
- `docs/migration/design/S<stage>-<area>.md`: contracts for the stage.
- `docs/migration/audit/S<stage>.md`: audit findings.

Rules:

1. Credit can run out at any moment. **Never leave the log for the end.**
2. Start of a round: fetch, read `STATE.md` and the last log, check that the branch HEAD matches, run the tests.
3. Before editing: create the round log with the intent, commit and push.
4. After each small unit (one component or one file): commit, update the log and `STATE.md`, push. Never hold more than one unit locally.
5. A broken checkpoint is allowed on a stage branch only if the commit starts with `wip:` and `STATE.md` says what is broken.
6. If `STATE.md` and Git disagree, Git wins; record the difference.
7. The repository is public: no secrets, personal data, account names, forum or channel IDs, Drive folder IDs or real hostnames in logs or fixtures. Everything in English.
8. Never merge. The owner authorizes each merge after the audit.

`STATE.md` template:

```markdown
Stage: <n> — <branch>
Status: in progress | ready for audit | fixing | ready for review | merged
Last good commit: <hash>
Done: <units>
Next action: <one concrete step, with file path>
Broken or unverified: <list>
Tests: <command → result>
```

Round log template:

```markdown
# S<stage>-R<round> — <date> (<agent>)
Start commit: <hash>
Node: <version>
Intent:
Changes: (append after each unit)
Decisions and reasons:
Tests run:
Not verified:
Stopped at / next:
```

## 7. Audit (Claude)

For each stage: read the full diff, run tests, typecheck and build, compare screenshots in two trees, check section 3, run the mutation checks, write findings in `docs/migration/audit/`, fix them in separate commits starting with `audit:`, then hand over to the independent reviewer and report to the owner.

## 8. Owner decisions

Approved by the owner on 13 December 2026. They authorize no merge, deployment, Private update or invitation by themselves; each of those still needs the owner's explicit approval.

| Decision | Approved | Consequence |
| --- | --- | --- |
| D1 — Private mirror | Review the mirror after each merged stage. Rehearse locally in S2 (hashes, exclusions, dependencies, rollback). Update Private only with separate owner approval. | Drift surfaces stage by stage instead of at S10. |
| D2 — Feature freeze | Freeze only the modules of the active stage until its merge. S2 lists its extraction files explicitly. Íris work continues on `main` and is reconciled before S9. | Refresh affected screenshot baselines when `main` advances. |
| D3 — Executor access | Astra has push access. The S1-R01 intent push confirms it; if it fails, stop. Main and merges stay under owner control. | Another agent's access proves nothing about Astra's. |
| D4 — Shell | Astro stays as shell and bundler; React roots are mounted with `createRoot` from bundled page scripts, as `ShaftActions` does. | `client:*` islands only after separate CSP and loading checks. |
| D5 — Shared hosting | Direction: other people use the owner's infrastructure with no access to his data; self-hosting stays possible. A separate programme with its own step 0 starts after S2 merges, on a dedicated host outside Private, with per-account data and credentials, separate Drive and Telegram links and privileged features off for members by default. | Until then S1 records current exposure (local ZIPs and lessons after logout, the empty-account activity bucket, `rhea-mcp-request`, absent status fields) without fixing it. No one is invited before that programme's first audit. |
| D6 — Stage 1 merge | Approved on 14 December 2026: merge `chore/ui-safety-net` after the S1-R07.1 audit, before CI. | Stage 2 opens with the CI round for the safety net (S2-R01): pinned browser and fonts in a reproducible image, screenshot reference regenerated there, failure artifacts. `fix/mtproto-test-determinism` follows as its own branch and pull request before S2 closes. |
| D7 — Stage 4 before stage 3 closes | Approved on 15 December 2026: open stage 4 (`feat/react-drive`) from current main while stage 3 (`feat/react-shell`, last audited at `4f7a9ce`, S3-R01 and S3-R02 accepted with reservations) pauses unmerged. Stage 3 resumes later; a defect that makes the shell inoperative is fixed on its own branch first. | Stage 4 branches from main, not from stage 3. Its modules (section 4) are frozen on main and on stage 3. Stage 4 changes upload behavior only, never the upload markup, `UploadAbyss.astro`, `rhea.mjs` view selection or the stage 3 navigation; shared references (chunks, screenshots, storage) are reconciled when the second of the two stages integrates, by the controlled update path. Merge order is decided by the owner. |

## 9. Prompt for the executor (first round and every handoff)

```text
Repository: github.com/indiolibanes/RHEA. You are the executor of the React migration
of the web interface in apps/web. Fetch all branches. Read AGENTS.md and
docs/migration/PLAN.md, find the active stage as described in section 6, then read its
STATE.md and latest round log. If the plan is not on main yet, it is on the branch
docs/react-migration-plan. Follow the log protocol (section 6) exactly: log intent first,
push after every unit. If S0 is open or any D1–D5 decision is pending, stop before S1.
Work only on the current stage. Do not merge. When the exit
criteria are met, set Status to "ready for audit", open the pull request and stop.
```
