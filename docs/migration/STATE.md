# Migration state

Stage: 10 — `chore/react-cleanup`.

Status: merged. The base is `e41e85eeea665e248c6bb630316b6974ba031c64`,
the merge of [PR #259](https://github.com/indiolibanes/RHEA/pull/259).

S10-R01 removes the unreferenced Iris model store and Telegram collection panel.
The README, contributor guidance and mirror runbook describe the current
architecture and the rollback procedure. See the [stage design](design/S10-cleanup.md)
and [round log](log/S10-R01.md).

Neon approved `dd992617cf7ae2d9e95eb516fdeedecca7664163` after static review.
[PR #260](https://github.com/indiolibanes/RHEA/pull/260) integrated the audited tree
in `c47d60e6159779c394581684baa50dc51cadc5ed`. The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50400368758)
passed. The owner authorized the separate Private mirror update under D1.

Host rehearsal found two runtime paths still used by Private. The mirror
retains the Iris receipt helpers and the JavaScript entry for the MEGA link
parser. The React views continue to use the existing TypeScript interface.

## Archived S9 closure at #259

Neon approved the S9 candidate `7bfd02b4977643abe93d07088049d9985a127788`
statically with environment reservations. [PR #259](https://github.com/indiolibanes/RHEA/pull/259)
integrated that tree. The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50387517273)
passed. The synthetic D1 rehearsal verified 292 mirrored files, preserved 18 host-owned
files and restored the 283-file base mirror and stamp byte for byte. The following
round notes describe the work before the merge.

Stage: 9 — `feat/react-iris`.

Status: ready for audit. The base is `16f127a815c48a4121c8503babcced8c2860bd0d`,
the merge of [PR #258](https://github.com/indiolibanes/RHEA/pull/258).
The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50310074355)
passed on that tree.

S9-R01 migrated the scan omissions list to React. At both viewports,
the candidate reopened a lesson and resumed a ZIP created on `main`
with the same browser storage. The local two-tree comparison matched
97 image captures and two redirects. See the [stage design](design/S9-iris.md)
and [S9-R01](log/S9-R01.md).

S9-R02 moved the followed-tag and recent-illustration lists to React.
The built-page checks preserved saved follows, filters, the rights
gate and keyboard focus when removing tags. The two list captures match
at both viewport widths. See [the round log](log/S9-R02.md).

S9-R03 moved the file results of an Íris batch to React. The browser
checks passed for partial ZIPs, retries, the rights gate and keyboard
focus at both reference widths. See [the round log](log/S9-R03.md).

S9-R04 moved Pixiv curation to React. The browser checks preserved
one row per work, the manual confirmation sequence and both saved
states across reloads at both widths. See [the round log](log/S9-R04.md).

S9-R05 moved the Íris result cards to React. The browser checks covered
selection through pagination and hidden results, saved history badges,
and reopening a ZIP at both widths. See [the round log](log/S9-R05.md).

S9-R06 characterized the ZIP recovery panel and diagnosis at both
viewport widths. A checkpoint produced by the stage base survived a
reload and an explicit pause. Resumption fetched only the missing
originals, and reopening the completed ZIP fetched none. See
[the round log](log/S9-R06.md).

S9-R07 moved the recovery and diagnosis presentation to React.
Browser checks retained the keyboard focus target and status region
through pause and resumption, reopened the saved ZIP, and covered
discarding it in another tab. See [the round log](log/S9-R07.md).

S9-R08 characterized active transfer feedback. The browser checks
covered ZIP progress and focus, a pause before the results reopen,
the individual download cancel label, and Drive progress before
and after a receipt. See [the round log](log/S9-R08.md).

S9-R09 moved the foreground transfer controls, native progress
element and atomic status to React. The browser checks exercised the
foreground pause button, then resumed the same checkpoint and
distinguished active Drive uploads from confirmed receipts.
See [the round log](log/S9-R09.md).

S9-R10 characterized the background status and last-transfer
receipt, including a failed status read and the interruption
request. The followed export checks exercised a local pause and
resumed a partial upload with its existing reservations. See
[the round log](log/S9-R10.md).

S9-R11 moved the background and followed transfer feedback to React.
Browser checks retained the background status and stop-button nodes,
confirmed that the completed receipt survives reopening the page, and
exercised the followed export's mobile layout, pause and resumption.
The cross-build checks preserved a saved lesson and resumed and reopened
a ZIP from the stage base with the same browser storage.
See [the round log](log/S9-R11.md).

## Archived S8 closure at #257

[PR #257](https://github.com/indiolibanes/RHEA/pull/257) integrated S8
after independent static review and successful
[UI](https://github.com/indiolibanes/RHEA/actions/runs/50301510015) and
[Web and MCP](https://github.com/indiolibanes/RHEA/actions/runs/50301510019)
checks on `df5c32239dd19f20486874f31eaed3ad76523288`.
The merge `6e814fdfa588e119b8174fbc5f4b70ded65b2ca7` has the same tree.
The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50303862663)
passed. The historical entries below predate integration.

Stage: 8 — `feat/react-library-rebuild`, reconciled with main after
[PR #256](https://github.com/indiolibanes/RHEA/pull/256).

Status: in progress. S8-R01 migrated the plan and metadata figures
in the letter rebuild review to a deferred typed React view. The
native numbers stay visible while the view loads. See [the design](design/S8-library-rebuild.md)
and [round log](log/S8-R01.md).

S8-R02 reconciled the original Stage 8 branch with the Stage 3 merge
and migrated the verified progress labels for the local and backup
destinations. Browser checks covered updated and removed targets
while the renderer loads. See [S8-R02](log/S8-R02.md).

S8-R03 migrated the rebuild activity status and estimate to deferred
React. The browser checks confirmed that the panel keeps its last
verified progress through reader unavailability and updates after
recovery. See [S8-R03](log/S8-R03.md).

S8-R04 migrated the current destination and reader call counters into
the deferred activity view. The native and React paths preserve the
verified snapshot during an outage. Stopping the panel discards
pending presentation before reopening. See [S8-R04](log/S8-R04.md).

S8-R05 migrated the solar caption and controls to deferred React.
The scale and keyboard focus survive the native-to-React handoff.
The controller retains the verified orbit, motion behavior, canvas
fallback and deferred 3D scene. See [S8-R05](log/S8-R05.md).

S8-R06 characterized the organization operation and migrated its
read-only receipt labels. The native bars track separate destinations
while the deferred view loads. The browser verified one explicit
approval, the wait, and completion after reload. See [S8-R06](log/S8-R06.md).

S8-R07 migrated the manual publication preview's ordered list to the
existing deferred text renderer. The native dialog still owns focus and
explicit confirmation. The browser verified that reopening while the
renderer loads shows only the latest preview. See [S8-R07](log/S8-R07.md).

S8-R08 migrated the manual publication review and copy action labels to
the existing deferred text renderer. The browser verified the reader
cooldown, an explicitly paused copy across reload, and recovery after the
deadline. See [S8-R08](log/S8-R08.md).

S8-R09 migrated the organization panel's result and recovery notices to
the deferred text renderer. The native live region and controller retain
their roles. The browser verified the latest notice, the separate
receipts and the reset after an interrupted copy. See [S8-R09](log/S8-R09.md).

S8-R10 fixed the duplicated pause notice during a pending batch, the
disconnect message after an idle snapshot, and stale wait text after
stopping. Browser coverage includes the publication notice and receipts
when their view fails or when a reset supersedes an in-flight import,
plus destination-check cancellation and retry with the original run ID.
See [S8-R10](log/S8-R10.md).

Next action: independent review of the R01–R10 evidence and pinned CI on
the published candidate. Stage 4 R19 is already in main through #251.

## Archived S3 closure at #256

[PR #255](https://github.com/indiolibanes/RHEA/pull/255) integrated navigation.
[PR #256](https://github.com/indiolibanes/RHEA/pull/256) integrated appearance,
Operations Center, Activity and Assistant/MCP after Neon's independent review.
[UI safety net](https://github.com/indiolibanes/RHEA/actions/runs/50189023516)
and [Web and MCP](https://github.com/indiolibanes/RHEA/actions/runs/50189023576)
passed on `52a1a2803bc53fa6e038569c8e382be3edc422dc`. The merge
`c5881baf026048cf6427e4288df90c9b2f4302a5` has the same tree.
The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50190960938)
passed on main.
See [S3-POST-255](log/S3-POST-255.md).

## Archived S7 closure at #254

Stage 7 merged into main with the owner's authorization in
[#254](https://github.com/indiolibanes/RHEA/pull/254). The merge tree
equals the checked PR head. Both [PR UI](https://github.com/indiolibanes/RHEA/actions/runs/50158366167)
and [web and MCP](https://github.com/indiolibanes/RHEA/actions/runs/50158366207)
passed. The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50160317692)
verifies main. Neon approved the product candidate statically with an
environment reservation.
The synthetic host rehearsal verified the 270-file merge mirror and
restored the exact previous manifest on rollback.

Stage 7 base: `8c02ac907eaade895be13d915c455f392c24e3e9` (PR #253 merge).
The [post-merge UI check](https://github.com/indiolibanes/RHEA/actions/runs/50130366260) passed.

S7-R01 migrated read-only duplicate suggestions to TypeScript and a
deferred React view. The three standalone mirrored smokes and the bundled Library flows
passed. The stale-snapshot negative control, build, typechecks, web,
adapter, MCP and lazy checks also passed. The one
desktop approval screenshot discrepancy matched on three isolated
rechecks per tree. Canonical screenshots were preserved.

The S7-R01 [pinned UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50134148541)
passed on `9b6887acc3a849728fd18aa4bd83378e1504e3de` on its second attempt.

S7-R02 migrated the read-only catalog results and preserved the correction
form, its browser storage and the shared episode audit entry point. Local
flows and the 99-record visual comparison passed. See [S7-R02](log/S7-R02.md).

S7-R03 migrated text lists for reader and mirror approval, receipts,
imports and forum volume. Approval details stay visible during deferred
loading. See [S7-R03](log/S7-R03.md).

S7-R04 migrated provider and recorded-audit results, including clearing
across provider and topic changes. See [S7-R04](log/S7-R04.md).

S7-R05 migrated forum topic posts and series evidence. Built Library
flows and the standalone letter rebuild smoke passed. All eight local
Library screenshot hashes matched R02. See [S7-R05](log/S7-R05.md).

S7-R06 typed the test bot status boundary. Its scenarios and the full
Library suite passed. See [S7-R06](log/S7-R06.md).

Verified Stage 7 product candidate: `ccbc86024423da9d5f555ecef56f80d2fb3a77a8`.
The two-tree comparison, synthetic mirror rehearsal and executor review
passed. Neon reviewed the exact candidate and requested no patch.
See [the verdict and verification record](audit/S7.md).

[S7-R06-A1](log/S7-R06-A1.md) aligned the mobile smoke fixture with the
metadata endpoint.

## Archived S6 closure at #253

[PR #253](https://github.com/indiolibanes/RHEA/pull/253) is merged. F1, F2
and H1 were fixed with regression coverage at both widths.
The historical entry below predates integration.

Stage: 6 — `feat/react-image-catalog`, from Stage 5 merge
`b942563e064a5c929e9cb4e1b3bd57cf822459df`.

Status: ready for integration (S6-R04-A1 corrections verified locally). Stage 3 stays paused under D7 at
0788bc5d0f2904317428658f826f557f487d6bfe. S3-R01 and S3-R02 remain
accepted with reservations.

S6-R01 moved the published Acervo result hierarchy to a typed React
view loaded on demand. The browser checks covered both viewports,
disclosure state on append and pagehide during renderer loading.
See [the Stage 6 design](design/S6-image-catalog.md) and
[the round log](log/S6-R01.md).

S6-R02 typed the published Acervo controller and the host contract
it uses. The browser checks covered clearing prior results on a 403
and restarting without a cursor on a 409. See [the round log](log/S6-R02.md).

S6-R03: typed public character references with deferred React results,
validated links and query lifetime checks. Final focused browser tests,
local catalog screenshots, lazy loading and refreshed inventory passed.
The pinned push run 50103508965 passed. Neon reviewed it as part of S6.
See [round log](log/S6-R03.md).

S6-R04 typed the Image Catalog controller, fingerprints and ONNX
tagging in product commit `fceb96361be991aaa81d6d165b37ac2b64c8c12a`.
The closing checkpoint refreshes the bundle inventory and covers
rejection of an incompatible model and CSV pair followed by successful
retry. Local web, adapter, MCP, typechecks and browser validation
passed. The synthetic host mirror and its rollback verified. See
[round log](log/S6-R04.md) for results and known gaps.

Last good commit: `6472015c8fd9df7b819e9b44e6f63c1584b6d547`. The
[pinned UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50115448647)
passed on this commit.

Neon accepted S6 statically with reservations. The owner authorized F1,
F2 and H1 corrections before integrating PR #253.
See [the audit](audit/S6.md) and [the correction round](log/S6-R04-A1.md).

S6-R04-A1 closes F1, F2 and H1. Both focused browser suites and three
negative controls verified the corrections. The updated bundle reference,
both typechecks and local web, adapter and MCP checks passed. The local
comparison matched all 97 screenshot hashes and 99 route/state records.

Next action: qualify and integrate PR #253. Once merged, S7 starts
from the actual main head with the Telegram Library design and intent log.
Further MEGA work remains deferred.

## Archived S5 closure at #252

Stage 5 merged into main with the owner's authorization in
[#252](https://github.com/indiolibanes/RHEA/pull/252).
[Web and MCP](https://github.com/indiolibanes/RHEA/actions/runs/50091318146),
[PR UI](https://github.com/indiolibanes/RHEA/actions/runs/50091318070)
and [push UI](https://github.com/indiolibanes/RHEA/actions/runs/50090970144)
passed on the integration head. The merge tree matches that head.
A [post-merge UI run](https://github.com/indiolibanes/RHEA/actions/runs/50093667056)
checks the same tree on main.
A local mirror and rollback rehearsal verified the 239-file mirror
and preserved the synthetic host files. Private deployment is separate.

The MEGA explorer is typed and renders results and breadcrumbs with
React. The organized Cloud results also render with React and load
only when the fallback is active. The redirect to Acervo preserves
the query and fragment. The synthetic browser and visual checks passed
at both widths. See [round S5-R01](log/S5-R01.md) and the
[design](design/S5-mega-cloud.md).

S5-R02 typed the organized search controller, coalesced identical
requests in flight, and made unavailable pagination retryable.
See [the round log](log/S5-R02.md). Further MEGA work is deferred at
the owner's request.

S5-R03 made the shared Cloud transport skip cancelled work before
fetch and retry, and release completed delay listeners. The web suite
passed 706 tests with one skip. All 97 local PNG pairs and 99 route and
state records matched R01. See [the round log](log/S5-R03.md).

Neon accepted R02 and R03 statically with reservations. S5-R03-A1
fixes F1 so a fresh organized search supersedes pagination, and
covers the late binary response in L1. The browser regression and
the isolated negative control verified both cases.
See [the round log](log/S5-R03-A1.md).

Neon approved S5-R03-A1 statically with F1 and L1 resolved and
no new defects. See [the verdict and runtime evidence](audit/S5-R02-R03.md).

Last good product commit: `da16c5c0e011ec9bc2008ee24c329ac25676ccdb`.

## Archived S4 closure at #251

Stage 4 merged into main with the owner's authorization. All three
checks completed successfully on the merge head: [web and MCP](https://github.com/indiolibanes/RHEA/actions/runs/50070690865),
[PR UI](https://github.com/indiolibanes/RHEA/actions/runs/50070690873)
and [push UI](https://github.com/indiolibanes/RHEA/actions/runs/50070675077).
The only CI repair changed the dependency installation order. The
runtime evidence was reproduced by the executor. Neon reviewed it
statically and accepted it with its provenance reservation.
The [post-merge UI workflow](https://github.com/indiolibanes/RHEA/actions/runs/50073168677)
passed on main.

Last verified Stage 4 product commit: 5f037c716f463f15361d436405cb46262de56d24.

Last good commit before S4-R09: 94f6ce5914149694fc1046ae961d963f216dd9e3 (push run 49892457133 passed).

Done: S4-R01 accepted with reservations. S4-R02 added Node resolution coverage for the three icon consumers, typed the OAuth signal protocol and verified server authority in the browser. The independent audit accepted S4-R02 with reservations and added OAuth tests in 37a9a04. See log/S4-R02.md.

S4-R03: Astra reviewed 37a9a04 independently and reproduced all 20 mutation detections. The owner requested continuation. See log/S4-R03.md.

S4-R03 candidate: 7cdc38904c0aafe744ea6cc7c2946e21eec11f78 (inventory), source 57e3783, race tests d906cae. Local inventory passed with 66 assets. The pinned workflow on the closing push remains authoritative.

S4-R03 verification: 16 disclosure cases, 15 mutation detections with restored controls and 40 matching local PNGs per tree.

S4-R03 audit: accepted with reservations after corrections 875c26e, 9b3cdaf, a0cbeee, 66d29c4 and a88d152 (audit/S4-R03.md). Last good commit: a88d152ea1c57ffb0fd015340fd6830989728362 (push run 49693655851, attempt 2).

S4-R04 entry: independently reviewed the audit corrections on fa0b8df (green push 49696241825). The owner chose a reload hint. Implemented in 4206230 with inventory 0f7fcf8. See log/S4-R04.md.

S4-R04 identity: closed each OAuth test return tab after the message and status request. Last verified entry b849e11 passed push 49699496086. See log/S4-R04.md for the delayed listing reproduction and mutation results.

S4-R04 tools and panel: typed HTTP policy and Drive links, deferred React batches, lifecycle and conflict coverage. See log/S4-R04.md for local results, the inherited main inventory mismatch and push history.

S4-R05: typed workspace Explorer and React folder controls in f4ba945, inventory b4a5af2. See log/S4-R05.md.

S4-R06: typed shared listing, dialogs and recognition with React breadcrumbs in 9e012eb, inventory d9a168c. See log/S4-R06.md.

S4-R04–R06 audit: accepted with reservations (audit/S4-R04-R06.md). Last good commit: a576f2a874434cd4056bc8dfc4e6d3d084c64c0b (push run 49851430436). Tests: web 670 passed, one native skip.

S4-R07: shared Drive and collection display controls in a663786. See log/S4-R07.md.

S4-R08: selection, visible entries and file actions in 9611c47. See log/S4-R08.md.

S4-R09: React rows, details and preview lifetime in 1ed9c76. See log/S4-R09.md.

S4-R09-A1: owner requested Neon F1–F3 and stale-response protection on 64b1719. See log/S4-R09-A1.md.

S4-R09-A1: source 27a5e9d and inventory 8b17cdd ready for review. 52 focused cases, 12 mutation detections with restored controls, 12 matching PNG pairs. Inventory verified.

S4-R09-A2: Neon accepted A1 statically after receiving the complete material. Test commit c33dcc8 covers direct file switching and disposal during pending reads. See log/S4-R09-A2.md.

S4-R10: A2 accepted statically, push 49925729567 passed. Notification tests and late-read probes added.

S4-R12: the Drive details root owns recognition results. The synthetic
fingerprint view matched the previous DOM and screenshot at both widths.
The Explorer asset grew from 56,091 to 56,522 bytes. No other asset changed.

S4-R13: typed public and local references with React candidate results
and cancellation for stale lookups and embeddings. See log/S4-R13.md.

S4-R14: React model controls, atomic model and CSV persistence, and
superseded restore protection. See log/S4-R14.md.

S4-R15: typed artist organization, a React plan preview, and cancellation
between write batches with completed receipts preserved. See log/S4-R15.md.

S4-R16: the duplicate review now uses typed controls and a React preview.
Scope is verified at the library lock and during writes and undo.
See log/S4-R16.md.

S4-R17: typed shared writes with session and view validation across
confirmation, batches and undo. See log/S4-R17.md.

S4-R17-A1: Neon confirmed two findings. Late write responses now respect
the listing generation. Duplicate review and undo respect the session
generation even when the same account reconnects. See log/S4-R17-A1.md.

S4-R18: typed connection and navigation with superseded session protection
in both the UI and the API account cache. See log/S4-R18.md.

S4-R18-A1: Neon F1 through F3 fixed. Disconnect settlement and recognition
results respect their originating generation, and workspace boundaries
clear the recognition lens. Pinned push run 49953413145 passed.
See log/S4-R18-A1.md.

S4-R19: shared Drive and Acervo batches stop when the server reports an
account change. Prior receipts and ordinary revision-conflict behavior
are preserved. See log/S4-R19.md.

Neon approved R18-A1 and R19 statically and requested no patches.
Pinned push run 50062821614 passed on the reviewed R19 commit. See
[the verdict and reproduction steps](audit/S4-R18-A1-R19.md).

S4-R19-A2: both reviewed commits passed from detached clean checkouts.
Build, typechecks, identity, upload and chunk checks passed. The R18
baseline reproduces the disconnect, recognition and lens failures, and
the R18-A1 baseline reproduces the R19 account-conflict batch defect.
The repeated main/R19 visual comparison matched 97 PNG pairs and 99
route and state records. Canonical CI passed on the reviewed commits
and on documentation checkpoint 1f4bb9a with the same application tree.
See [runtime verification](audit/S4-R18-A1-R19.md#runtime-verification).

S4-R19-A3: the web dependencies install before the PR web tests.
See [the CI repair](log/S4-R19-A3.md).

Broken or unverified: candidate artifact 16845120736 was not downloaded by the audit (blocked host). Local Chromium 141 reported an aborted status read during the mobile #telegram redirect. The audit could not reproduce it with Chromium 158, a 153 headless shell or CPU throttling, and pinned CI passed. Whether the initial-load case should tolerate that superseded abort is an owner or stage 3 decision. S2 F4/F5/A2 and paused S3 N2/Q2 remain open.

Tests: S4-R02 web 661 passed, one skipped, after the audit fix; 20 OAuth and import mutants killed. Build, both typechecks, 64 assets, 11 routes, four deferred entries and MCP passed. Six DOM and six status PNG pairs matched main.

S4-R01 tests: branch web 653 passed, one skipped. Build, both typechecks, UI foundation, nine browser suites, storage, lazy 22 + 8, classifier 56, adapter 260 and MCP 1 passed. Seven icon mutants killed. 12 byte-identical HTML pairs. Pinned visual and chunk checks passed. After e6e0742 Node resolves all three icon imports. The workspace explorer imports directly. The other controllers require the browser DOM at startup.

## Archived S2 closure at #242

Stage: 2 — `feat/react-foundation`, merged in PR #241. Stage 3 has not started.

Status: implementation, independent code review, main reconciliation, formal reference refresh, pre-merge CI and actual post-merge workflow qualification are complete. This closing change updates documentation only.

Last good source: `396f2bfb214adca3e7759eecba13242b784937fd` (authorized PR #241 merge, tree identical to qualified candidate `e7d005cfdea1c817f5b5de41d3283a6153e7f288`). The closing documentation does not change the product, workflow, classifier or references qualified at that source.

Done: S1-R01 through S1-R07.1 merged in #231. S2-R01 reproducible CI and the probe classifier, including independently verified F1.11. S2-R02 strict UI configuration, React ownership/cleanup helpers and typed workspace/destination extraction. S2-R03 reconciled current main and the independently reviewed adapter PR #240 (`394cf89`), refreshed only the two evidenced Iris image hashes, regenerated and reconciled chunks, and rehearsed the current mirror with rollback. See `log/S2-R03.md` and `audit/S2.md`.

Next action: begin the planned S3 design on a fresh `feat/react-shell` branch from current main, starting with `docs/migration/design/S3-shell.md`. S3 has not been implemented. The separate D5 programme is not part of this stage and has not started.

Tests: qualified candidate web 641 passed and one skip, adapter 260/260, MCP 1/1, classifier 56/56, workspace tests 2/2, build and both typechecks passed. Exact-head PR workflows 49393000021 (UI) and 49393001295 (web/MCP), plus push 49392597074, passed. The pinned UI covers ten suites, chunks, 22 initial visits and eight first uses, and 97 image states with five identical frames plus two redirects. Formal refresh run 49392767455 passed on evidence-only commit `8a8a8b5`; its 99-record manifest is byte-identical to the reference (SHA-256 `a32b143acf0e7e272579c8539b9ccbd784bdef5e5de5d5e4b5585e1e788dcef0`). All 81 distinct PNG digests and dimensions were independently checked.

Real dispatch gates on the merge source: normal main [49394667927](https://github.com/indiolibanes/RHEA/actions/runs/49394667927) passed. CSS [49396292153](https://github.com/indiolibanes/RHEA/actions/runs/49396292153), chunk [49396425871](https://github.com/indiolibanes/RHEA/actions/runs/49396425871), title [49396577465](https://github.com/indiolibanes/RHEA/actions/runs/49396577465), and lazy [49396731377](https://github.com/indiolibanes/RHEA/actions/runs/49396731377) all produced coherent `detected` verdicts, reproduced by offline replay. Their Actions failures are the expected negative-control failures. Each used an isolated ref at the exact same source SHA. Candidate update [49396944332](https://github.com/indiolibanes/RHEA/actions/runs/49396944332) passed on main; its 99-record manifest and all 81 distinct PNGs match the committed reference. Forbidden update plus CSS [49398380175](https://github.com/indiolibanes/RHEA/actions/runs/49398380175) was explicitly rejected before npm ci, build, mutation or capture; no candidate or build record was produced. That request correctly yields `inconclusive`, not a detection. Candidate and guard ran sequentially after normal main success, with the existing concurrency rule unchanged.

Mirror and bundle evidence: 205 main files to 208 candidate files; 18 host-owned files preserved; installed dependencies and host types passed; a mutation was refused; rollback restored the stamp byte for byte. The two build inventories have 64 assets: 59 identical, four importers changed only by filename substitutions, and tools +319 raw bytes. Routes and dynamic imports are identical after substitution. Full dist digests are per execution: the existing random SVG gradient IDs in `RheaFace.astro` change HTML bytes between independent builds; whole-dist cross-run equality is not claimed.

Broken or unverified: F4 (PyPI wheel hashes), F5 (same-ref concurrency cancellation) and A2 (MEGA emoji rendering) remain reservations. I1 (raw offline fetch error), B3 (no case pages after ZIP preparation), provider-only follow redisplay, L1 (Library fragment cleared on load), L2 (focus after Escape), catalog breadcrumb overflow and Acervo free-text history remain product observations. D5 local browser exposure, provider preference, preview correction and import cache keys remain outside the completed parity checks. R10 (retained Iris model data without migration) and R6 (positive Wasm startup) remain open. No real Private/Cloudflare, OAuth, Drive, Telegram or Android-device qualification is claimed. Local Chromium could not launch because of the execution environment's Unix socket restriction; pinned CI provides the browser results.

Authorization: the owner authorized completing and merging the implemented work on 14 December 2026. PR #240 and PR #241 were merged by the coordinating agent. This closure does not deploy Private or other services, start a later product phase, or invite users.
