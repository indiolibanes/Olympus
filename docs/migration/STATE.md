# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress

Last good commit: `0cc7d58` (main, step 0 merged in PR #220)

Done: S1-R01 units 0 (intent), 1 (design note) and 2 (harness and default fixtures).

Next action: add `apps/web/tests/ui-routes-smoke.py` (unit 3 of S1-R01).

Broken or unverified: adapter tests are intermittent (PLAN section 1; separate `fix/mtproto-test-determinism`). Astra's push access unverified (this round is run by Claude). Private, visual parity, live integrations and Android hardware unverified.

Tests: baseline on `0cc7d58`, Node 24.24.0 — web 620 pass, 1 skipped; build and Iris typecheck pass; adapter 260/260 in this run; MCP 1 pass.
