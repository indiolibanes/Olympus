# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R04 browser scenarios passed)

Last good commit: `8040041bc5110f91ea07871b6e74816ca53febdd` (verified parent of the documentation-only close, see log/S1-R03.md).

Done: S1-R01 through S1-R03 and S1-R04 Library flows. Corrected Drive and harness coverage, added MEGA, Cloud, Acervo and image catalog smokes, and verified seven mutations in disposable copies.

Next action: S1-R04 mutation checks and docs/migration/design/S1-safety-net.md.

Broken or unverified: long catalog breadcrumbs overflow at both widths. Acervo excludes free text from history. Model inference, derived traits, screenshots, identity, CI, Private, live services and Android hardware remain unverified. Adapter intermittency is tracked separately.

Tests: Node 24.24.0. Web 620 passed, one skipped. Build, Iris typecheck, adapter (260), MCP (1), routes and states passed. Each new smoke passed three consecutive times at both widths. See log/S1-R03.md for durations and limits.
