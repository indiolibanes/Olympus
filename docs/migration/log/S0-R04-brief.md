# Opus — audit step 0 and return the stage 1 execution plan

You are Opus, the planning reviewer for the React and TypeScript migration of apps/web in github.com/indiolibanes/RHEA. Return a decision-ready review and a concrete S1 plan for the owner and Astra. Answer the owner in Brazilian Portuguese. Write the proposed executor prompt in English, consistent with repository policy. Preserve Brazilian Portuguese UI copy.

## Authority and evidence

This is a read-only planning assignment. Fetch all branches into a disposable local clone. Do not edit tracked files, create a stage branch, open a PR, publish logs, push, merge, deploy, mirror, invite users or change decisions. The round log protocol applies to future implementation. Use synthetic data only. Do not contact real integrations or use credentials.

1. Record exact fetched SHAs for origin/main and origin/docs/react-migration-plan, their merge base, the reviewed revision and Node version. Read AGENTS.md, docs/migration/PLAN.md, STATE.md, audit/S0.md and log/S0-R01.md through S0-R03.md on the planning branch. Compare the R02 handoff at 54d57cf, corrected PLAN at 8347bb2 and current tip. Identify later changes and any drift from b7fa8c5. If the branch has moved, review the actual tree and explain the impact.
2. Audit all twelve findings against source, manifest, build output, tests and .github/workflows/gemini-mcp.yml. Give file and line evidence for corrections. Separate verified behavior, inferred risks and unavailable evidence. Check whether R03 introduced contradictions across scope, freeze, stage exits and handoff. List proposed amendments without applying them.
3. Recompute DOM coverage independently. Compare the union and duplicates against the 68 paths in section 4. Check event bridges, canvas, Astro shells and the existing TSX root. Identify excluded logic, contract imports, public scripts, host files and dependencies crossing stages. Check both adapter Dockerfiles. Confirm every primary assignment or propose a reasoned change.
4. Evaluate D1–D5 separately. For each, present the recommendation, trade-off, owner question and effect on S1 if deferred or rejected. Keep the confirmed shared-hosting direction distinct from the proposed schedule. Review status fields, actor-keyed Drive links, differing owner gates, local state and account changes. Do not infer Private behavior from the public tree or treat an absent field as permission.
5. Verify the Node 24 baseline where possible in an isolated checkout. Record commands, versions, exit codes, skips and failed attempts. Investigate the R03 discrepancy in telegram-mtproto/rebuild-dual.test.mjs:401–416 using the synthetic test only. Compare the wait for sends with the moment final status becomes visible. Report whether the evidence supports a timing issue, a product regression or neither. Also assess inventory-crash.test.mjs:95,124 (restart offset) and rebuild-dual.test.mjs:949 (missing stopped issue) from the overlapping suite run. Include the standalone reconciliation failure at inventory-crash.test.mjs:195. Distinguish concurrent and standalone observations. Keep any fix separate. Do not hide failures with retries, change timeouts, weaken assertions or silently accept a new baseline. State the impact on S1 readiness.
6. Reconcile the seven Python smokes with the three invoked by the workflow, the four mirrored tests and the separate collection demo. Run available local checks, distinguishing built pages, isolated harnesses and untested live behavior. Explain missing prerequisites without claiming unrun passes.

## Required S1 proposal

Design a safety net for the current interface on the future branch chore/ui-safety-net. Do not implement any of it. Describe what is reusable and the minimum new work, with explicit file paths.

- Build a matrix of all ten RHEA routes, entry points, states, existing assertions, remaining gaps, proposed test files and CI jobs. Include arquivos, fragment navigation, Cloud redirect preserving query and hash, both Acervo modes, Iris Acervo, MEGA key handling, catalog, MCP, operations and activity. Keep dormant Cloud controls disconnected.
- Specify local preview startup, deterministic synthetic fixtures, route and header contracts, network containment, error injection and cleanup. Model missing capabilities, two tabs, logout and account switching. Separate known exposure risks from expected parity. Include uploads, approval and cancellation, ZIP resume, corrections and storage compatibility. Preserve host-derived, literal and legacy keys.
- Define reproducible screenshots at 390 and 1200 px, fonts, clock, locale, time zone, motion, themes, contrast, keyboard behavior and review of intentional differences. Cover empty, loading, offline, error and long-name states. Specify console and CSP assertions per output, including dynamic hashes, and first-use chunk measurements. Justify thresholds with data or mark them pending measurement.
- Propose CI commands, job ordering, independent failure artifacts, runtime and dependency implications. Describe how to diagnose intermittent failures and how to roll back test infrastructure. No production UI changes, shared contract rewrites, account implementation, new live permissions or Private operations belong in S1.
- Break execution into ordered rounds starting with S1-R01. For each give purpose, exact files, prerequisites, test commands, acceptance evidence, rollback and stop conditions. Include the first intent push as an executor-access check under D3, with no assumption that another agent's credentials transfer. Explain the S1 exit gate and independent review before any S2 work.

## Return in one response

1. Give separate verdicts on the corrected plan and readiness to start S1. Identify blocking issues, nonblocking risks and unknowns with evidence.
2. Provide a D1–D5 decision table, a coverage delta and the proposed route-by-state test matrix.
3. Provide the ordered S1 plan, CI and artifact strategy, acceptance checklist and scope exclusions.
4. End with a copy-ready English prompt for Astra covering S1-R01 only. Make it conditional on owner decisions, the owner's step 0 merge and a fresh main checkout. State exactly where Astra should stop.

Stop after returning the proposal. Do not execute the plan.
