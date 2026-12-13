# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R06 complete and audited)

Last good commit: `22f3a7dbeb2ae935f89458e4b8fbbd081d8369fa` (verified parent of the documentation-only audit close; resolve the close with `git log -1 --format=%H -- docs/migration/log/S1-R06.md`).

Done: S1-R01 through S1-R06, including R04 and R05 audits. Identity transitions at both widths, 11 fresh storage contexts covering eight IndexedDB schemas, and seven rebuilt mutations detected. See log/S1-R06.md.

Next action: S1-R07 (screenshots and chunks).

Broken or unverified: I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. Screenshots, chunk inventory, CI, Private, live services and Android hardware unverified.

Tests: Node 24.24.0. Web 620 passed, one skipped. Build, Iris typecheck, MCP and eight previous UI smokes passed. Identity and storage each passed three consecutive runs. Adapter baseline 260/260, final 259/260 (known rebuild-dual.test.mjs:401, no retry).
