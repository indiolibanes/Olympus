# Adapter test determinism — 14 December 2026

Start commit: 78bd445a9f279acee36a66ecb5abffe3e55d7dc1. Node 24.24.0, npm 11.21.3.

Intent: isolate the checkpoint observed after a reader restart from its next page write. Synchronize the hosting test with the end of the background copy. Preserve the crash points, the first cursor assertion, all publication checks and the final mirror state. Test files only.

Baseline: web 639 passed and one skipped, build and Iris typecheck passed. Adapter and MCP results follow in the verification entry.
