# Migration state

Stage: 1 — `chore/ui-safety-net`, merged into main under D6. Stage 2 — `feat/react-foundation`, not started.

Status: S1-R07.1 complete and audited (audit/S1-R07.md, PASS WITH RESERVATIONS). The owner approved the stage 1 merge before CI (PLAN D6).

Last good commit: 298696a52469d7dca2efe98562b9983fa5a62fab (unit 4, integrated main f918667).

Done: S1-R01 through S1-R07.1. Current Iris and Drive tests, seven observed IndexedDB schemas in 11 fresh contexts, pinned screenshots with canvas diffs, Brotli inventory and six counter-proofs. See log/S1-R07.1.md.

Next action: S2-R01 (CI for the stage 1 safety net in a reproducible browser and font environment, on `feat/react-foundation`). Then `fix/mtproto-test-determinism` as its own branch, then the stage 2 foundation rounds.

Broken or unverified: A1 (screenshot reference reproduces only in the executor's Chromium 153 archive and font set; CI must regenerate it in a pinned image), A2 (MEGA `↗` renders as colour emoji on some systems and shifts the layout, product). I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. CI, Private, live services and Android hardware unverified. R10: the removed Iris model editor leaves existing model data without migration. R6: positive Wasm startup remains untested.

Tests: 635 web passed, one native HTMLRewriter skip. Build, Iris typecheck, all ten UI suites, 260 adapter tests and one MCP test passed. Three consecutive passes each for screenshots, chunks and lazy loading. All six mutations detected and restorations green.
