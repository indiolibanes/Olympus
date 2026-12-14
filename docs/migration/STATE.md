# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: S1-R07.1 complete. Stage 1 remains in progress.

Last good commit: 298696a52469d7dca2efe98562b9983fa5a62fab (unit 4, integrated main f918667).

Done: S1-R01 through S1-R07.1. Current Iris and Drive tests, seven observed IndexedDB schemas in 11 fresh contexts, pinned screenshots with canvas diffs, Brotli inventory and six counter-proofs. See log/S1-R07.1.md.

Next action: S1-R08 (CI) requires the owner’s go-ahead. Do not start before approval.

Broken or unverified: I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. CI, Private, live services and Android hardware unverified. R10: the removed Iris model editor leaves existing model data without migration. R6: positive Wasm startup remains untested.

Tests: 635 web passed, one native HTMLRewriter skip. Build, Iris typecheck, all ten UI suites, 260 adapter tests and one MCP test passed. Three consecutive passes each for screenshots, chunks and lazy loading. All six mutations detected and restorations green.
