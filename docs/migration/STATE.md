# Migration state

Stage: 4 — `feat/react-drive`, based on main de98f7a177835faefbb5678287a5c8c03609a381 under owner decision D7 (PLAN section 8).

Status: in progress. Stage 3 (`feat/react-shell`) is paused unmerged; its tip 0788bc5d0f2904317428658f826f557f487d6bfe only records the pause after the last accepted content 4f7a9ce57676b7f12e24fdf10666b17820a123fb: S3-R01 (shared navigation) and S3-R02 (view selection) are accepted with reservations; the remaining shell units have not started.

Last good commit: 356de9c05b0b07282f22cf529b07531bf0662672 (audit test fixes over f1909c9; see `audit/S4-R01.md` for its CI).

Done: S4-R01 Units 0 through 3, accepted with reservations by the independent audit in `docs/migration/audit/S4-R01.md`. The audit's test fixes await review by someone else. See `docs/migration/log/S4-R01.md` for the sequential baseline, CI evidence, consumer corrections and the two Iris entry replacements from #244. #243 already updated the chunk inventory.

Next action: review the audit test fixes, then S4-R01 Unit 4 — migrate file-icons to strict TypeScript and compare the four listings (explorer, Drive disclosure, full Drive and Iris Acervo) against main at 390 and 1200 px.

Broken or unverified: candidate artifact 16845120736 was not downloaded by the audit (blocked host). Local Chromium 141 reported an aborted status read during the mobile #telegram redirect. The audit could not reproduce it with Chromium 158, a 153 headless shell or CPU throttling, and pinned CI passed. Whether the initial-load case should tolerate that superseded abort is an owner or stage 3 decision. S2 reservations and paused S3 N2/Q2 remain. No product change.

Tests: web 653 passed, one skipped, after the audit fixes. All 29 mutation controls (11 original and 18 audit) are killed. Build and both typechecks passed. Local browser checks passed except routes after configuring Chromium. Probe classifier 56 passed, adapter 260 passed on its only attempt, MCP 1 passed. Intent push 49463079707 confirmed the main failures in chunks and screenshots. Chunks and screenshots refreshed. Candidate dispatch 49464877510 and normal push 49465939428 passed.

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
