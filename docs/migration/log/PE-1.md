# PE-1 — Iris foreground Drive recovery

Start commit `545403509a2868cd133842fda20f666ec632abac`. Node `24.24.0`.

A foreground batch could stop on an HTTP 503 or stay busy while a source read stalled. The saved-batch check required a second action and normally contacted the Drive before showing recent local receipts.

- Show the saved-batch diagnosis when a Drive batch pauses, retains conflicts, or reopens with pending work. Treat legacy checkpoints without a pending flag as recoverable. Count source processing and Drive confirmations independently. Read the pinned batch's local receipts in one transaction, including when the Drive endpoint is unavailable.
- Offer recovery after 45 seconds without an update while the tab is visible. Recovery cancels the active attempt and waits for it to release the ZIP lock before reopening the same checkpoint. The existing Drive transfer code checks reservations before resending bytes.
- Add browser coverage for a stuck original read, repeated Drive 503 responses, local receipt visibility, and batch recovery after reload. The fixture covers the foreground browser path with synthetic files. Live Drive writes and physical Android are outside the validation.
