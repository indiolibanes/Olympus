# Migration state

Stage: 2 — `feat/react-foundation`

Status: in progress. S2-R01 under D6.

Last good commit: 7a855738942be207af6d5a66ea3c2e0809299b76 (main, PR #231).

Done: S1-R01 through S1-R07.1 merged. S2-R01 baseline recorded and unit 1 workflow added. See log/S2-R01.md.

Next action: S2-R01 unit 2, review the CI candidate, commit its exact manifest and verify twice (A1).

Broken or unverified: A1 (screenshot reference reproduces only in the executor's Chromium 153 archive and font set; CI must regenerate it in a pinned image), A2 (MEGA `↗` renders as colour emoji on some systems and shifts the layout, product). I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. CI, Private, live services and Android hardware unverified. R10: the removed Iris model editor leaves existing model data without migration. R6: positive Wasm startup remains untested.

Tests: web 635 passed, one skipped. Build, Iris typecheck, ten UI suites, chunks, lazy loading, screenshots, and one MCP test passed sequentially on the local pin. Adapter 259/260, known rebuild-dual.test.mjs:401 failure (busy vs mirror_done). No retry.
