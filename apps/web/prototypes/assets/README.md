# Automatically archived assets

The React and TypeScript preview runs outside the shipping routes and the
active UI migration. A verified generation event sends the original file to
`Horologiarius RHEA / Assets / <project>`. The generating job supplies its
project from trusted context. With no project, the destination is
`Assets / Sem projeto`. A filename never determines project or origin.

The receipt tracks the source artifact, project, category, size and Drive file
ID. A pending delivery keeps its first project. A completed receipt is not
reconciled against Drive, so manually deleting the copy stays effective. Two
distinct generated files may have the same name.

## Production integration

1. **Start with generation through a controlled producer.** Bind the job to
   the authenticated RHEA identity, provider workspace and project on the
   server. After an OpenAI Responses run or a Claude code-execution response,
   call the corresponding adapter in `provider-api.ts`. The OpenAI path
   follows container file citations and checks that provider metadata says
   `source: assistant`. The Claude path reads only IDs emitted by a successful
   execution and checks `downloadable`. The server-only clients in
   `provider-server.ts` fetch metadata and bytes from the official APIs.
   Keep their credentials in the producer, out of the React bundle and out
   of incoming requests. The official endpoints are documented by
   [OpenAI](https://developers.openai.com/api/reference/typescript/resources/containers/subresources/files)
   and [Anthropic](https://platform.claude.com/docs/en/build-with-claude/files).
2. **Bind Drive writes to the existing workspace.** The preview transport
   targets the scoped RHEA Drive API. Both folders are resolved under the
   app-created Drive root. A production worker needs an explicit destination
   binding and a renewable link for the same actor. Use scoped Drive access
   for this task, even when the account also has Hyperion's full Drive link.
   The existing chat connector supports organizing Drive files but cannot
   transfer the artifact bytes.
3. **Persist delivery outside the browser.** Implement the journal and
   serialization contract in `automatic.ts` using the host's durable storage.
   Persist each reservation and final receipt. After an ambiguous transfer,
   probe the previous reservation before attempting another write. Stage
   large binaries on the producer or in private storage and stream bounded
   chunks in production. The preview does not establish a Worker memory
   budget or unattended recovery across devices.
4. **Pilot with one synthetic file from each producer.** Check original bytes
   and project destination in the private Drive. Replay delivery, delete the
   Drive copy manually and replay again to verify it stays deleted. Use a
   second account to check that the first account's folders and receipts are
   inaccessible.

Ordinary ChatGPT and Claude web conversations have a separate path. Library
metadata can identify generated ChatGPT files, but the RHEA host has no
subscription to Library creations or access to its bytes. The Claude Files
API covers outputs from authorized API executions. Do not treat either
account login or an MCP metadata action as authorization to read all chats
or transfer their files. Expose an explicit export action from the originating
app for those workflows when it supports file transfer.

## Local validation

From `apps/web`:

```sh
npm ci
node --test prototypes/assets/catalog.test.mjs
./node_modules/.bin/tsc -p prototypes/assets/tsconfig.json
./node_modules/.bin/astro dev --root prototypes/assets
```

The preview uses synthetic provider events and Drive data. It has no live
credentials, deployment or background subscription. The production sink
still needs OAuth and device verification. The existing RHEA transport caps
individual files at 512 MiB.
