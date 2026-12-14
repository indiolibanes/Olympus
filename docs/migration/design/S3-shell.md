# S3 workspace shell

## Rendering and ownership

Astro owns the document and the first paint under D4. Render one shared list of links into both existing navigation landmarks at build time. Preserve anchor semantics, icon order, accessible names, focus order and fragment URLs without JavaScript. Keep both landmarks in the DOM. The browser controller updates both current markers. Do not hydrate or recreate these links. Use typed props for the shared template. The UI tsc project checks standalone TypeScript, not Astro templates. Verify rendered output in Chromium.

Later interactive units may use mountReact in bundled scripts. Each needs a single owner, a disposal path for listeners, timers, requests and previews, and a test for remount and page restoration. Avoid replacing a subtree still owned by legacy code. Retain lazy imports and treat missing host capabilities as unknown. No new router, identity model or persistence.

## View contracts

| View | DOM, events and ownership | Storage, requests and failure boundaries |
| --- | --- | --- |
| Workspace header and tabs | Both /rhea and /rhea/arquivos retain the skip link, #conteudo, .side-nav and .section-nav. Initial location is #explorador. #assistente and #mcp-review select the assistant. #enviar opens upload details. #telegram replaces the location with /rhea/library. Reflect hashchange, popstate and persisted pageshow. Keep rhea-explorer-activated and rhea-assistant-activated on repeat visits. | No API for navigation. Preserve mcp_request and the connected Drive return through #armazenamento with session key rhea-mcp-request. Storage denial must leave plain links usable. Preserve pagehide preview teardown. |
| Face and icons | BrandIcon stays decorative with empty alt. RheaFace ships SVG before canvas. Preserve data-rhea-lamps, unique SVG identifiers, keyboard rhea:poke, greeting rotation and reduced motion. | Local assets only. Keep static fallback. No remote logo lookup. |
| Appearance | Keep synchronous settings.js before paint, deferred combo.js, .view-options and mobile details. Retain authored defaults, contrast, serious-mode styling where present, glass and Marfim light theme. | Read rhea.appearance.v2, relay.appearance.v2 then legacy rhea.appearance.v1 per settings.js. Keep malformed or blocked storage fallback. Write only the existing preference key. |
| Upload abyss | Keep #upload-scene, data-phase, SVG IDs, #abyss-percent, #abyss-headline and details. S4 owns drag/drop, progress, retries, conflict and cancellation behavior. | No separate request or store for the graphic. Keep progress, waiting, interrupted and failed states bound to the existing queue. |
| Operations | Preserve [data-operations-center], English dialog, opener focus, status, pagination and rhea:published-collection-status. Abort polling on pagehide and refresh on pageshow. | Use operationsRequest under the host prefix. Preserve start idempotency, run and view binding, 409 refresh, read-only, wait, offline and capacity states. Never infer support for other operations. |
| Activity | Keep [data-activity], status, filters, sort and day/action views. Handle rhea:activity-account and rhea:activity-changed. Keep account separation and recovery on online/pageshow. | host.storage + '-activity' IndexedDB v1, journal and transfers. Preserve mobile-drive-iris-* and mobile-drive-image via apiPath. Distinguish no records, interrupted transfers, offline, abort and unavailable storage. |
| Assistant and MCP | Preserve #assistente, provider selection, instructions, explicit review and confirmations. Refresh grants on activation. Keep rejected, unavailable, expired, pending and revoked states separate. | Retain session key above and host.storage + '-mcp-label:' + grant ID. Keep mcp-start, invite, grants, review, approve, unlink, revoke-all, plans, plan-review and plan-execute under their existing mcp- prefixed paths. Preserve proofs, headers and server enforcement. Never grant access on mount. |

## Evidence and sequence

1. R01 covers the two static navigation rails. Compare the original and candidate builds on both entries, at 390 and 1200 px, including keyboard activation and history. Assert href, label, icon assets and active marker independently of the template.
2. Next isolate view selection and activation tests before changing its controller. Then review face and settings startup, upload markup, operations, activity and assistant units separately. Test cleanup and stale responses before transferring each owner.
3. For each interactive unit inventory empty, loading, error, offline, long content, focus, motion and themes against S1 fixtures. For the static list, loading and API failures are inapplicable. Keep the pinned screenshot gate, lazy and chunk inventories, CSP and storage checks. Record missing states before migration. Compare main and branch with identical fixtures. Mutate any touched approval or containment guard in a disposable copy.
4. Rehearse the mirror before stage acceptance. Device behavior, Private deployment and live integrations remain outside local evidence. No S3 closure based on this first round.
