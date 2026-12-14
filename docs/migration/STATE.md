# Migration state

Stage: 2 — `feat/react-foundation`

Status: fixing — integration qualification after owner-authorized merge of adapter PR #240. S2-R02 implementation is complete; S2-R03 reconciles current main and closes the final review and CI.  S2-R01 complete under D6 and audited (audit/S2-R01.md, PASS WITH RESERVATIONS). Astra reviewed those corrections (PASS WITH RESERVATIONS). S2-R01.1 applied Astra's reference-collision patch (27e3780) and a probe verdict (99f7d71, ec8772d, 4d4c2c3). Astra reopened F1; S2-R01.2 hardened the classifier. Astra then found F1.7 to F1.10; S2-R01.3 corrected them (see audit/S2-R01.md) and Astra verified those corrections. Astra also found that the classifier could ignore a message-free exception (F1.11). S2-R01.4 corrected F1.11 and is ready for independent review. The real dispatch of the four probes and of a reference update waits for the workflow on the default branch.

Last good commit: 8a4e161449d2b968e026a6f5a216dbef02bb3c82 (normal control after four counter-proofs).

Done: S1-R01 through S1-R07.1 merged. S2-R01 complete. A1 verified twice in pinned CI, A2 documented, A3 corrected. Four intended failures and a passing clean control. See log/S2-R01.md.

Next action: finish S2-R03 qualification of the integrated main, publish the stage PR, and obtain the independent reviewer verdict and final CI before the coordinating agent merges it.

Broken or unverified: A2 (MEGA `↗` renders as colour emoji on some systems and shifts the layout, product). I1 (raw offline fetch error, product), B3 (no case pages after preparing a ZIP), provider-only follow redisplay outside synthetic coverage. Product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. Adapter PR #240 was reviewed and merged as 394cf89; the stage now includes its fixture corrections. D5 shared browser exposure (ZIP, labels, hints, activity, stored follows and pending MCP request) remains open. Provider preference, preview correction and import cache keys unobserved. Private, live services and Android hardware unverified. R10: the removed Iris model editor leaves existing model data without migration. R6: positive Wasm startup remains untested.

Tests: web 635 passed, one skipped. Build, Iris typecheck, ten UI suites, chunks, lazy loading, screenshots, and one MCP test passed sequentially on the local pin. Adapter 259/260, known rebuild-dual.test.mjs:401 failure (busy vs mirror_done). No retry. CI verified the complete UI safety net. Direct workflow_dispatch remains unverified before the workflow reaches the default branch.
