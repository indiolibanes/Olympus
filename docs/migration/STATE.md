# Migration state

Stage: 0 — `docs/react-migration-plan`
Status: ready for owner review (not merged)
Last good commit: `b7fa8c5` (base); plan commit on this branch
Done: audit of `main`, baseline measurements, plan, handoff protocol, AGENTS.md; shared-hosting direction recorded (finding 11, D6).
Next action: the owner decides D1–D6 in `docs/migration/PLAN.md` section 8 and merges this branch. Then stage 1 (`chore/ui-safety-net`) starts from `main`, round S1-R01, beginning with a stub host API for `/rhea/mega`.
Broken or unverified: Playwright smokes, Node 24, visual QA, Private host, Cloudflare Access, Google OAuth, D1, Telegram, Android device.
Tests: on `b7fa8c5` with Node 22.23.5 — `apps/web` `npm test` 620 pass, 1 skipped; `npm run build` passes; `npm run typecheck:iris` passes; `telegram-mtproto` `npm test` 260 pass; `apps/mcp` 1 pass.
