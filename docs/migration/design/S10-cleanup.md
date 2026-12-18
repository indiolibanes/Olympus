# Stage 10 — Cleanup and final qualification

The baseline is the audited S9 merge `e41e85eeea665e248c6bb630316b6974ba031c64`.
The cleanup covers web UI legacy code and project documentation.

| Boundary | Evidence |
| --- | --- |
| Reachability | Check import declarations, dynamic and indirect loading, Astro routes, built URLs, workers, tests, documentation, server imports and host consumers where available. Retain files such as compatibility adapters when a consumer or an unresolved contract remains. |
| Browser | Compare the emitted route and asset inventories and the UI references. Retain appearance, CSP, keyboard and storage contracts and the existing suite. |
| Mirror | Verify a local host against the committed source, preserve host-owned paths, detect a changed file and restore the exact baseline stamp and content on rollback. D1 governs any actual host update. |
| Review | Qualify pinned CI on the pull request. Record removal evidence and environment limits so the final reviewer can inspect them independently. |
