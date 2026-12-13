# Migration state

Stage: 0 — `docs/react-migration-plan`
Status: in progress (independent review, D1–D5 pending)
Last good commit: `66a4873` (findings on plan `82785b5`)
Done: Independent findings and owner inventory recorded, file matrix proposed. Initial audit of `main`, baseline measurements, plan, handoff protocol, AGENTS.md; shared-hosting direction recorded (finding 11, D5).
Next action: finish browser verification and handoff in `docs/migration/audit/S0.md`.
Broken or unverified: Playwright smokes, visual QA, Private host, Cloudflare Access, Google OAuth, D1, Telegram, Android device.
Tests: Node 24.24.0 reproduced the following results. on `b7fa8c5` with Node 22.23.5 — `apps/web` `npm test` 620 pass, 1 skipped; `npm run build` passes; `npm run typecheck:iris` passes; `telegram-mtproto` `npm test` 260 pass; `apps/mcp` 1 pass.
