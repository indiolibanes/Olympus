# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R03 unit 0)

Start checkpoint: `4cbf27c` (R02 closing commit).

Done: R01 harness, fixtures and route checks retained. D3 confirmed. R02 added 44 scenarios across four routes at 390 and 1200 px and updated the [design matrix](design/S1-safety-net.md).

Next action: S1-R03 unit 1, resolve audit conditions before new coverage.

Broken or unverified: intermittent adapter failures remain separate from the UI work. CI, screenshot parity, Private, real integrations and Android hardware remain unverified.

Tests: R03 baseline web 620 passed, one skipped. Build, Iris types, routes, states, adapter (260) and MCP (1) passed.
