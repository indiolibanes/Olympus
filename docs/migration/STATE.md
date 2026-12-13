# Migration state

Stage: 0 — `docs/react-migration-plan`

Status: ready for owner merge (D1–D5 approved on 13 December 2026, unmerged)

Last good commit: the head of this branch. Main base `b7fa8c5`.

Done: R03 integrated the [independent audit](audit/S0.md) into [PLAN](PLAN.md). R04 recorded the Opus review, the owner's decisions D1–D5 (PLAN section 8) and the amendments for the Dockerfile paths, mirrored smokes and adapter repeatability. The Opus brief moved to [log/S0-R04-brief.md](log/S0-R04-brief.md).

Next action: the owner merges this branch into `main`. Then S1-R01 starts from a fresh `main` on `chore/ui-safety-net`, beginning with the intent push that confirms executor access (D3).

Broken or unverified: adapter tests are intermittent (see PLAN section 1); the fix belongs to `fix/mtproto-test-determinism`, not to S1. Native HTMLRewriter skipped. Private, visual parity, live integrations, Android hardware and Astra's push access remain unverified.

Tests: Node 24.24.0, web 620 passed and one skipped, build and Iris typecheck passed, MCP one passed. MTProto full runs passed 259, 260, 258 and 259 of 260. R02 passed seven Chromium smokes on main.
