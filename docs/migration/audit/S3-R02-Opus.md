# Opus assignment — S3-R02 independent audit and correction

Audit only the workspace view selection extraction in [indiolibanes/RHEA](https://github.com/indiolibanes/RHEA) on `feat/react-shell`. Report to the owner in Brazilian Portuguese. Keep repository content in English and preserve the existing interface language. This assignment ends at a decision on this round.

## Establish provenance first

- Read AGENTS.md, RHEA — Files Structured.md if present, docs/migration/PLAN.md sections 3–8, STATE.md, design/S3-shell.md, design/S1-safety-net.md, audit/S3-R01.md and log/S3-R02.md.
- Fetch the branch and main. The pre-round baseline is `e199fde38351422e60f9bdc499c7057e2a0fb6fc`. The review and intent commit is `a6ae24dc66c08a3a667b75a47b55d5d26f0fa902`. The first implementation checkpoint is `3c0e68eccf151cdd602147ae3168c13772b397e8`. The verified code and inventory candidate is [9e56c21072e17e11387bc9d26fe825b863c69a51](https://github.com/indiolibanes/RHEA/commit/9e56c21072e17e11387bc9d26fe825b863c69a51), [run 49432860984](https://github.com/indiolibanes/RHEA/actions/runs/49432860984). Verify the subsequent documentation-only head and its CI independently. Confirm full ancestry, tree, changed paths, every run, cancellation, attempt and workflow at that SHA. Identify later commits separately. If the branch moved into another unit, review the specified SHA in isolation and stop writes.
- Verify the final diff excludes temporary diagnostics, workflow changes, host-owned files, permission changes, product changes outside the workspace selector and any unrelated reference changes. Compare the chunk checker byte for byte with the baseline. Reconcile the findings in 3e051ea and 9a87df5 with the corrected test. Document the distinction between DOM order and actual sequential keyboard focus. Do not assume that the original S3-R01 ZIP was available to the executor.

## Independent behavioral oracle

Build both revisions in clean separate checkouts. Read the old reflectView before reading the extracted helper. Derive an independent truth table for the selected view, redirect, storage reads, upload opening, history and dispatched events. Do not import the new selector into the oracle.

1. Cross both /rhea and /rhea/arquivos with 390 and 1200 px. Include blank, unknown, #conteudo, #explorador, #enviar, #assistente, #mcp-review, #armazenamento and #telegram. Test missing, empty, repeated and encoded mcp_request and drive parameters. Check that the Telegram redirect wins even with MCP present and preserves replace semantics.
2. Verify the exact rhea-mcp-request key is read only on #armazenamento with the first drive value connected and no mcp_request. Cover null, empty, nonempty and denied sessionStorage. Do not confuse reads from the mounted MCP panel with selection reads. Confirm there is no new persistence, API call or authorization decision in the selector. #enviar opens only when the explorer is selected.
3. Test direct assistant and direct explorer entry with a clean cache. Record actual requests for both emitted JS modules, mount counts, subsequent activation events and the visible view. Exercise rapid switches before a delayed module resolves, repeated same-view fragments, back/forward, persisted pageshow, click, skip link, Enter, resizing and repeated popstate. Test hidden views and both current markers, including the hidden rail. Distinguish one network fetch from one mount. Report pre-existing behavior separately.
4. In disposable copies only, reverse the #telegram precedence, read storage unconditionally, remove the same-view guard and load the opposite module eagerly. Bind each mutation to a failing assertion for the intended reason. Restore clean copies and verify they pass. Never weaken existing checks or update a reference to absorb a failure.
5. Rebuild the original and candidate with identical tools. Inspect asset names, sizes, compressed bytes, SHA-256, route ownership and dynamic edges using node scripts/ui-chunks.mjs --inventory in apps/web. Match the candidate to the dedicated reference commit and its source run. Explain every difference. Verify no new eager module, no CSP or storage change and no visual drift. Check mirror inclusion of the TypeScript module with a disposable synthetic host.

## Reproduce and correct

Use Node 24 and the exact Playwright image digest, Python packages, browser and font fingerprints in ui-safety-net.yml and the screenshot reference. Set ASTRO_TELEMETRY_DISABLED=1, DO_NOT_TRACK=1 and disable npm audit, funding and update checks. Record exact tool versions. Use only local synthetic fixtures. Run sequentially from the respective clean trees.

```bash
(cd apps/web && npm ci && npm test && npm run build && npm run typecheck:iris && npm run typecheck:ui)
(cd apps/web/telegram-mtproto && npm ci --ignore-scripts && npm test)
node --test apps/mcp/tests/rhea-mcp.test.mjs
```

Reproduce the classifier, foundation harness, ten suites, chunk, lazy and screenshot steps from the pinned workflow. Separate CI evidence from independent execution. Inspect routes and status artifacts where accessible. Record every skipped, failed or blocked test. No hidden retries.

Fix only demonstrated S3-R02 defects. Start with a failing regression, make the smallest correction and repeat targeted and full checks. Keep reflectView, DOM, history, optional session reads, both dynamic imports and events in rhea.mjs. Keep the TypeScript selector free of browser globals other than standard URL parsing. Preserve S3-R01 rail assertions. Follow the plan's intent and per-unit log protocol. Use normal fast-forward pushes only on the same branch. If a proven correction changes a bundle, inspect the complete inventory and use only the documented RHEA_UPDATE_CHUNKS=1 process in a dedicated commit with reason and provenance. No screenshot, CSP or other reference refresh. If unable to write safely, supply a patch.

Deliver docs/migration/audit/S3-R02.md, the exact reviewed and corrected commits, CI URLs, independent oracle and counterproof results, findings by severity with file and line, fixes and residual risks. Use PASS, FAIL, PARTIAL, BLOCKED or NOT RUN. Conclude ACCEPTED, ACCEPTED WITH RESERVATIONS or CHANGES REQUIRED for S3-R02 only. Request independent review of any corrections.

No PR, merge, rebase, force push, deploy, real data, Android qualification, Private changes, credentials, workflow edits, dependency changes, D5 or further S3 implementation. Do not integrate main or close stage 3.
