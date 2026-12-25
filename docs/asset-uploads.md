# Saving generated files to `Assets`

An assistant with the upload permission can save the files it generates into the Olympus workspace. The gateway
chooses the folder by fixed rules; no model decides where a file goes.

```
Olympus / Assets / <project or "Sem projeto"> / <section or file kind> / <YYYY-MM-DD> / <file>
```

File kinds come from the extension: `Modelos 3D`, `Imagens`, `Vídeos`, `Áudio`, `Documentos`, `Código`, `Pacotes`
and `Outros`. The date uses `RHEA_MCP_ASSET_TIMEZONE` (default `America/Sao_Paulo`).

## What the permission allows

Upload is a separate button on the consent screen, **Permitir organização e envio para Assets**, and includes the
organization permission. It only creates files and folders. It never renames, moves, overwrites or deletes anything
that existed before the request. A file with the same name and different content is saved as `name (2).ext`.
Identical content already in the destination folder is reported as `ALREADY_STORED`; the same file sent on another
day is stored again, in that day's folder. The only file the gateway moves to the trash is one it has just uploaded,
when the stored size or checksum does not match, or when it duplicates a file already there.

Files are limited to 64 MiB for upload links and streamed file references with a trustworthy uncompressed `Content-Length`. File references without that header (or with content encoding) are limited to 16 MiB to avoid exceeding the Worker memory limit. Use a single-use upload link for larger files without a known length.

## Two transports

**Upload link** (assistants with a code sandbox or a shell). `rhea_request_asset_upload` takes the name, size and
MD5, and returns a URL for one HTTP `PUT`. The link needs no other credential, expires in ten minutes, works once and
can only create the file it was issued for. Revoking the connection disables it. A failed transfer needs a new link.

```
curl -sS -T FILE "UPLOAD_URL"
```

**File reference** (ChatGPT). `rhea_save_asset` declares `_meta["openai/fileParams"]`, so ChatGPT passes a temporary
download URL and the gateway reads the file itself. Only HTTPS hosts listed in `RHEA_MCP_IMPORT_HOSTS` are read
(comma-separated, a leading dot matches subdomains, default `.oaiusercontent.com`), and redirects are refused.

This is separate from the [asset delivery pilot](asset-delivery-pilot.md), which downloads outputs of the provider
APIs with API keys and does not serve chat conversations.

## Enabling it

Nothing changes until a client has the flag. In this order:

1. Apply `apps/web/mcp-gateway/0008_asset_uploads.sql` to the `RHEA_MCP_DB` database.
2. In `RHEA_MCP_CLIENTS`, add `"upload": true` next to `"organize": true` for each client that may upload. Set the
   same value on the Worker and on Pages. Set `"provider": "gpt"` on the ChatGPT client to offer `rhea_save_asset`.
3. Deploy the Worker, then Pages.
4. In each assistant, reconnect the connector and choose the new button on the consent screen. Existing
   authorizations keep their old permissions. Refresh the connector's tool list.
5. For a sandbox that restricts outbound network access, allow the gateway domain. In Claude this is the allowed
   domain list of code execution.

To send files without asking each time, give the assistant a standing instruction, for example in its custom
instructions: "When you generate a file for me, save it to Olympus and tell me where it went. Use the project name."
A connector cannot pull files on its own.

## Not verified against live services

The tests use a synthetic Drive. These still need a real deployment, and are the open items for the next agent:

- **ChatGPT file reference.** Confirm that ChatGPT passes files it generated itself (not only files the person
  attached) and note the host of `download_url`. A refusal names the host; add it to `RHEA_MCP_IMPORT_HOSTS`.
- **Claude sandbox.** Confirm that the allowed domain list applies to the session that runs the `PUT`. There are
  reports of remote sessions ignoring it. Without network access the upload link cannot be used from there.
- **Resumable upload from a Worker.** The body is streamed to Drive through `FixedLengthStream`, which does not
  exist in the Node test runtime.
- **Worker limits.** A first upload into a new project makes about 25 Drive requests. Check it against the
  subrequest limit of the account's plan, and try a file close to 64 MiB.
- **Consent screen.** Check the new button and texts in a real browser session.
