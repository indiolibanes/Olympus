# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R05 complete and audited)

Last good commit: `5e018b663564ad915be974e142770d7d082742a3` (verified parent of the documentation-only audit close; resolve the close with `git log -1 --format=%H -- docs/migration/log/S1-R05.md`).

Done: S1-R01 through S1-R05, including the S1-R04 audit. Íris states, pagination, ZIP recovery, corrections, hints and stored follows at both widths. Desktop upload queue, retry and recovery. Five mutations detected; the S1-R05 audit added six more and fixed one survivor (`audit/S1-R05.md`).

Next action: S1-R06 (identity and storage). Start from design/S1-safety-net.md and the observed storage inventory in log/S1-R05.md.

Broken or unverified: I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. Screenshots, identity, full storage inventory, CI, Private, live services and Android hardware unverified.

Tests: Node 24.24.0. Web 620 passed, one skipped. Build, Iris typecheck, adapter 260/260, MCP 1 and all eight UI smokes passed. Both new suites passed three consecutive runs. See log/S1-R05.md.
