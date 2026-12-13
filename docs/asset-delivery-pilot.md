# Generated asset delivery pilot

PR 221 merged a standalone preview under `apps/web/prototypes/assets`.
The production Astro build excludes that directory. The preview uses a
synthetic Drive, and its uploader only resolves folders when it receives an
event. Merging the preview neither provisions a Drive folder nor activates
a source subscription.

The pilot implementation adds `POST /api/rhea/asset-ingest`. It runs behind
the existing same-origin Cloudflare Access gate on the dedicated RHEA host,
and is disabled by default. An authorized actor submits an artifact
reference, not a URL or a Drive destination. The server downloads the generated
output from the provider and writes it inside the app-created workspace at
`Assets/<project>`, or `Assets/Sem projeto`. The target Google account header
must match the actor's persistent scoped Drive link. The tenant-only
deployment does not admit this dedicated pilot route.

## Host setup for a live pilot

1. Review the target host and its app-managed Drive root. The Private host
   owns its routes, Access configuration and Drive adapter. Mirror and review
   the server implementation on that host separately. A merge in RHEA does not
   enable a matching Private/Relay route.
2. Apply `apps/web/mcp-gateway/0007_asset_delivery.sql` to the target's
   `RHEA_MCP_DB` after the existing migrations. It adds a receipt journal
   and a short-lived per-account lease. Reuse the existing scoped OAuth
   credentials and durable Drive link. If the link lacks offline consent,
   reconnect it from the host before testing. No full-Drive scope or MCP
   upload grant is needed for this pilot.
3. In a dedicated authenticated deployment, set
   `RHEA_ASSET_IMPORT_OWNER_SUB` to the approved Cloudflare Access subject.
   Configure `RHEA_ASSET_OPENAI_API_KEY` and/or
   `RHEA_ASSET_ANTHROPIC_API_KEY` as secrets from provider workspaces dedicated
   to the pilot. Configure only the sources that will be tested. Enable
   `RHEA_ASSET_IMPORT_ENABLED=true` only after verifying the migrations and
   link. Keep identifiers and credentials outside the repository.
4. From the authenticated same-origin application, send JSON with
   `{ "provider": "gpt", "containerId": "<output container>", "fileId": "<output ID>", "project": "<project>" }`
   or
   `{ "provider": "claude", "fileId": "<output ID>", "project": "<project>" }`.
   Use the `X-Rhea-Account` value from the protected status endpoint.
   OpenAI container metadata must identify an assistant output. Claude file
   metadata must permit downloading a generated output. Inputs are limited
   to 8 MiB in the pilot. The underlying Drive chunk requests and sealed
   reservations use the same helpers as the regular upload route.
5. Verify the Drive folder, original bytes, receipt and replay with disposable
   provider outputs. Drop the final response, repeat the request, and verify
   only one Drive file was created. Delete the copy manually and replay again.
   Disconnect the actor's Drive and verify a new event stops before a write.
   Disable the flag to stop accepting new imports.

The receipt is keyed by actor, linked Google account, provider and artifact.
It outlives the temporary upload session and is not reconciled against Drive
after success. An expired reservation is reported to the caller, rather than
creating a fresh Drive ID automatically. Do not clear receipts when cleaning
the target folder.

## Scope still pending

This route is a private, session-authenticated pilot. A producer must invoke
it with its reference after generating the output. No ChatGPT Library or
Claude chat subscription is installed. For execution without an open browser,
connect the producer to the host through a dedicated server-to-server entry
point with an explicit actor/account binding. Keep the existing Access gate
on browser routes. Larger files need a verified streaming staging strategy
and a separate memory and request budget. The MCP implementation is unchanged.
