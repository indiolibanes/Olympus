# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (round S1-R01 complete)

Last good commit: the head of `chore/ui-safety-net` after S1-R01 unit 3.

Done: S1-R01 — intent, design note (`design/S1-safety-net.md`), shared harness and default fixtures (`apps/web/tests/support/`), route test with CSP golden (`apps/web/tests/ui-routes-smoke.py`).

Next action: S1-R02 — add `apps/web/tests/ui-states-smoke.py` for empty, loading, error, offline, long-name and keyboard states of `/rhea`, `/rhea/arquivos`, `/rhea/gdrive` and `/rhea/iris/acervo`, using the harness.

Broken or unverified: no CI job yet (R08). Adapter tests intermittent (separate `fix/mtproto-test-determinism`). Astra's push access unverified (S1-R01 ran under Claude). Private, visual parity, live integrations and Android hardware unverified.

Tests: Node 24.24.0 — web 620 pass, 1 skipped; build and Iris typecheck pass; adapter 260/260 at the baseline run; MCP 1 pass; `python3 tests/ui-routes-smoke.py` passes (3 of 3 runs, about 52 s each).
