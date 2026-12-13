# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R04 complete, round audit pending)

Last good commit: `d1dd0dfa7791cd772bf9e4712c4f0368f50f2a26` (verified parent of the documentation-only close, see log/S1-R04.md).

Done: S1-R01 through S1-R04. Built Library reader, enrollment, catalog, topics, copy approval, topic mirroring, waiting, cancellation and letter recovery at both widths. Eleven distinct mutations detected.

Next action: independent Opus audit of S1-R04, starting with docs/migration/log/S1-R04.md and apps/web/tests/ui-flows-smoke.py. After review, reconcile S1-R05 remaining flows with docs/migration/design/S1-safety-net.md.

Broken or unverified: Escape from staging preview returns focus to the body. Long catalog breadcrumbs overflow. Acervo excludes free text from history. Model inference, derived traits, screenshots, identity, CI, Private, live services and Android hardware remain unverified. Adapter intermittency is tracked separately.

Tests: Node 24.24.0. Web 620 passed, one skipped. Build, Iris typecheck, adapter (260), MCP (1) and all six ui smokes passed. Library passed three consecutive times at both widths. See log/S1-R04.md for commands and limits.
