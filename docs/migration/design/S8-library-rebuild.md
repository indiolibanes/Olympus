# S8 — Organization and letter rebuild

The base is the authorized Stage 7 merge. Astro owns the route, static
layout, native dialogs and first paint. Stage 7's episode audit remains
available to the letter review. Stage 3 retains its separate shell
branch under D7.

## Ownership

| Area | Contract |
| --- | --- |
| Operation presentation | Keep the existing state labels, figure order and typography, Telegram publication links, work filters and section focus. |
| Organization and letter rebuild | Existing controllers own reads, cursor and wait recovery, explicit approvals, writes, retry and cancellation. Preserve approval tokens, payloads, operation IDs, stored state and host paths. |
| Rebuild activity | Keep local and backup receipts separate. Preserve the visibility, pause, retry and cancellation rules. |
| Solar progress | Keep progress fractions, motion preferences and the fallback. The `three` scene remains deferred until its existing first use. |
| Metadata enrichment | Preserve explicit provider selection, native review, the episode audit and the collection-specific failure messages. |

Test the built Library and the standalone MJS consumers with synthetic
data. Compare both viewport widths to the Stage 7 build. Preserve
stylesheet order, CSP, mirror ownership and canonical references.

## R01 — Letter review figures

The plan and metadata figures are read-only presentation. Render each
number and label using the same list, tags and literal text as the native
renderer. Lazily mount a typed React view for nonempty figures on the
bundled route. Keep the native figures visible while the view loads
and retain native rendering in the standalone consumers. Use the shared
Stage 7 deferred-rendering lifecycle so the latest values win.
Original controls own plan creation, authorization and execution.

Exercise the plan at 390 and 1200 px with the view held. Assert the
complete native figures, the matching React list after release,
approval still explicit and separate receipts after the synthetic
write and recovery.
