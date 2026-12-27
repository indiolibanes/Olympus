# PE — Rebuild backup without new intake

Start commit: `86070006442fab04967654d3203ec7367888e127`

Intent: Reordering an existing letter must prepare and verify both the replacement and backup destinations even when Requests has no files for the selected letter. Preserve existing captions and sheets. Keep the explicit approval, destination safety checks, origin preservation and separate verified receipts. Never delete or move live data as part of synthetic qualification.

Baseline: main UI safety net run 52149802527 passed; PR #382's UI and web/MCP runs passed. Local Node 24.24.0 contract suite passed (8/8). The local browser smoke was blocked by the unavailable Chromium binary; the full repository clone failed certificate validation. Qualification will use the pinned CI workflows without bypassing TLS or weakening checks.

Changes: the browser controller separates preservation of existing metadata from the requirement to copy to both destinations. It checks, creates or reopens the backup through the existing protected reader path, refuses preparation when backup is unavailable, and requires dual receipts. Regression tests exercise existing, missing and denied backup topics, no-intake dual approval, and protected clearing of occupied destinations. No real identifiers, credentials or files are used.

Local checks: JavaScript syntax and Python byte-compilation passed; expanded organization contract 9/9 passed. Browser runtime, full build, web, MTProto and MCP suites await CI; no real Telegram mutation or production deployment verified. The normal chunk-inventory gate is unchanged and must pass on the candidate. No merge without explicit authorization.
