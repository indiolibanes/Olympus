# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R02 unit 2)

Previous checkpoint: `68f5320` (workspace states).

Done: R02 workspace, Drive and collection checks passed at both widths. S1-R01 — intent, design note (`design/S1-safety-net.md`), shared harness and default fixtures (`apps/web/tests/support/`), route test with CSP golden (`apps/web/tests/ui-routes-smoke.py`).

Next action: S1-R02 unit 3, reconcile design and verify all states.

Broken or unverified: no CI job yet (R08). Adapter tests intermittent (separate `fix/mtproto-test-determinism`). Private, visual parity, live integrations and Android hardware unverified.

Tests: R02 baseline web 620 passed, one skipped. Build, Iris types, MCP and route smoke passed. Adapter 258 of 260, see log/S1-R02.md.
