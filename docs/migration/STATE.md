# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: S1-R07 in progress (baseline green)

Last good commit: b96f0024669cb457c51484d941c52c5f63491a78 (R06 audit close).

Done: S1-R01 through S1-R06, including R04 and R05 audits. Identity transitions at both widths, 11 fresh storage contexts covering eight IndexedDB schemas, and seven rebuilt mutations detected. See log/S1-R06.md.

Next action: S1-R07 browser first-use requests. Unit 5 inventories verified. Unit 4 visual references verified on four builds. Two prior smokes need reconciliation before integrating e73719c (see log).

Broken or unverified: I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. Browser chunk timing, CI, Private, live services and Android hardware unverified.

Tests: Node 24.24.0. Web 620 passed, one skipped. Build, Iris typecheck, MCP and eight previous UI smokes passed. Identity and storage each passed three consecutive runs. Adapter baseline 260/260, final 259/260 (known rebuild-dual.test.mjs:401, no retry).
