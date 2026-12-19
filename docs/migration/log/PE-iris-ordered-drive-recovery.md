# Iris ordered Drive upload recovery

Base: `028768b`. The Private client matches this base for the Drive transfer
and Iris panel modules. The host already implements Drive upload probes.

Intent: diagnose the first blocked upload and recover it in place, retaining
the existing reservation, saved originals and previously confirmed files.

Baseline: 711 web tests passed, one skipped. The web build, 264 MTProto tests
and MCP test passed.

The browser now stores the resumable upload ticket with the existing reservation.
A retry probes Google Drive for a receipt or the accepted offset before writing
more bytes. If a session expired, the same reservation reopens it. A blocked
upload records the file, step, HTTP status and the queue behind it. Explicit
name-conflict review retains its existing behavior.

Verification: 711 web tests passed, one skipped. The web build, Iris typecheck,
264 MTProto tests and MCP test passed. A local run of the transfer function
with a synthetic Drive verified five repeated 502 responses, persisted
session recovery, use of the accepted offset and ordered writes. The Chromium
wrapper in the local environment had no installed browser binary. The browser
scenario is included in CI. Live Drive and Android were outside verification.
