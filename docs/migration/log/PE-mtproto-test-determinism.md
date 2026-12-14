# Adapter test determinism — 14 December 2026

Start commit: 78bd445a9f279acee36a66ecb5abffe3e55d7dc1. Node 24.24.0, npm 11.21.3.

Intent: isolate the checkpoint observed after a reader restart from its next page write. Synchronize the hosting test with the end of the background copy. Preserve the crash points, the first cursor assertion, all publication checks and the final mirror state. Test files only.

Baseline: web 639 passed and one skipped, build and Iris typecheck passed. Adapter and MCP results follow in the verification entry.

The restart fixture now holds its first page response until the parent has inspected the durable record. A queued root may already be running at that point. Unblocking the response after inspection prevents a later commit from becoming the expected cursor for the earlier read. Interrupted and cancelled cases still check recovery metadata, exact cursor, rows and cleanup. The hosting test awaits the active client operation and yields to the lane release before making one status call.

Verification on Node 24.24.0: baseline adapter 260/260 and MCP 1/1. Eight focused tests passed including the five page commit crash points, two reconciliation points and hosting. After the change the full adapter passed 260/260, MCP 1/1, build and Iris typecheck passed. The concurrent web run passed 638 with one skip and one unrelated 50 ms timing failure at recognition.test.mjs:102. No assertion or retry budget changed.

## Pagination fixture

The parallel S2 baseline exposed inventory-operations.test.mjs:207. Creating 21 durable operations can exceed the old one-second scheduling delay. The worker can then remove queued rows before the pagination assertion. Freeze only setTimeout in that test and require a second page cursor explicitly. The real operations, storage, limits and scope checks still run. The focused case passed. After this change the full adapter passed 260/260 and the web suite passed 639 with one skip. The earlier timing failure remains recorded above.
