# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: S1-R07.1 in progress. Second integration and scoped reference refresh.

Last good commit: fc65e9c931cc0f2a48f78a58229c00661a0baf24 (verified before PRs #228 and #229).

Done: S1-R01 through S1-R06, including R04 and R05 audits. Identity transitions at both widths, 11 fresh storage contexts covering eight IndexedDB schemas, and seven rebuilt mutations detected. See log/S1-R06.md.

Next action: Verify each R07 suite three times and run all six counter-proofs. See log/S1-R07.1.md.

Broken or unverified: I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. CI, Private, live services and Android hardware unverified.

Tests: R07 web 620 pass, 1 skip, adapter 260 pass, MCP 1 pass, build and Iris typecheck passed. Ten stage UI scripts passed. Visual, chunk and first-use checks passed on five builds. R06 history follows. Node 24.24.0. Web 620 passed, one skipped. Build, Iris typecheck, MCP and eight previous UI smokes passed. Identity and storage each passed three consecutive runs. Adapter baseline 260/260, final 259/260 (known rebuild-dual.test.mjs:401, no retry).
