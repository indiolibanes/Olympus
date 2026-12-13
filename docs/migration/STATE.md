# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R02 unit 0)

Last good commit: `1fb6b4e` (R01 ending confirmed by owner).

Done: S1-R01 — intent, design note (`design/S1-safety-net.md`), shared harness and default fixtures (`apps/web/tests/support/`), route test with CSP golden (`apps/web/tests/ui-routes-smoke.py`).

Next action: S1-R02 — add `apps/web/tests/ui-states-smoke.py` for empty, loading, error, offline, long-name and keyboard states of `/rhea`, `/rhea/arquivos`, `/rhea/gdrive` and `/rhea/iris/acervo`, using the harness.

Broken or unverified: no CI job yet (R08). Adapter tests intermittent (separate `fix/mtproto-test-determinism`). Astra's push access unverified (S1-R01 ran under Claude). Private, visual parity, live integrations and Android hardware unverified.

Tests: R02 baseline web 620 passed, one skipped. Build, Iris types, MCP and route smoke passed. Adapter 258 of 260, see log/S1-R02.md.
