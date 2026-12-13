# Migration state

Stage: 0 — `docs/react-migration-plan`

Status: ready for review (independent review complete, owner decisions pending, unmerged)

Last good commit: `d3fc235` (coverage checkpoint before this handoff, main base `b7fa8c5`)

Done: R01 plan and baseline. R02 verified all twelve findings, recorded owner boundaries, proposed a 68-file coverage matrix and ran seven browser smokes. See `docs/migration/audit/S0.md` and `docs/migration/log/S0-R02.md`.

Next action: owner reviews the corrections in `docs/migration/audit/S0.md` and decides D1–D5 in `docs/migration/PLAN.md` section 8 before merge. Stage 1 has not started.

Broken or unverified: native HTMLRewriter test skipped. Visual parity, Private host, live Cloudflare Access, Google OAuth, remote D1, Telegram, Android hardware and stage 1 executor access remain unverified.

Tests: Node 24.24.0 matched the Node 22.23.5 baseline. Web 620 passed, one skipped. Build (11 pages) and typecheck:iris passed. MTProto 260 passed. MCP one passed. All seven Python smokes passed on main with headless Chromium 158.
