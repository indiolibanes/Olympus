# PE — Rebuild backup without new intake

Start commit: `86070006442fab04967654d3203ec7367888e127`

Intent: Reordering an existing letter must prepare and verify both the replacement and backup destinations even when Requests has no files for the selected letter. Preserve existing captions and sheets. Keep the explicit approval, destination safety checks, origin preservation and separate verified receipts. Never delete or move live data as part of synthetic qualification.

Baseline: main UI safety net run 52149802527 passed; PR #382's UI and web/MCP runs passed. Local Node 24.24.0 contract suite passed (8/8). The local browser smoke was blocked by the unavailable Chromium binary; the full repository clone failed certificate validation. Qualification will use the pinned CI workflows without bypassing TLS or weakening checks.
