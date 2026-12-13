# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (round S1-R02 complete)

Closing checkpoint: `docs: close S1-R02 with state coverage and verification results`. See [S1-R02](log/S1-R02.md) for the parent and verification command.

Done: R01 harness, fixtures and route checks retained. D3 confirmed. R02 added 44 scenarios across four routes at 390 and 1200 px and updated the [design matrix](design/S1-safety-net.md).

Next action: S1-R03 (MEGA, Cloud and Acervo, image catalog).

Broken or unverified: intermittent adapter failures remain separate from the UI work. CI, screenshot parity, Private, real integrations and Android hardware remain unverified.

Tests: Node 24.24.0. Web 620 passed and one skipped. Build, Iris typecheck and MCP passed. All 11 outputs passed route checks. State smoke passed three consecutive runs (54.882 s, 50.232 s, 39.231 s). Adapter baseline 258/260, final 259/260.
