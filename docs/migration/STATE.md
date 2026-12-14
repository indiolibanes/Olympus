# Migration state

Stage: 2 — `feat/react-foundation`

Status: in progress. S2-R01 under D6. Expected negative control failure for title in the temporary build.

Last good commit: 5e3675f09a30ce44c16c3351acfb141c99591dcb (second normal CI pass).

Done: S1-R01 through S1-R07.1 merged. S2-R01 units 0–3. A1 verified twice in CI, A2 documented, A3 corrected. See log/S2-R01.md.

Next action: S2-R01 unit 4, verify the title control on GitHub Actions.

Broken or unverified: A2 (MEGA `↗` renders as colour emoji on some systems and shifts the layout, product). I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. Private, live services and Android hardware unverified. R10: the removed Iris model editor leaves existing model data without migration. R6: positive Wasm startup remains untested.

Tests: web 635 passed, one skipped. Build, Iris typecheck, ten UI suites, chunks, lazy loading, screenshots, and one MCP test passed sequentially on the local pin. Adapter 259/260, known rebuild-dual.test.mjs:401 failure (busy vs mirror_done). No retry.
