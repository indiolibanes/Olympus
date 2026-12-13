# Automatic Assets prototype

A general-purpose React and TypeScript prototype outside the shipping Astro
routes and active migration stage. Every accepted event writes directly to
the single `Assets` folder inside the RHEA-managed Drive workspace. Files keep
their original names and bytes. Different events with the same name may
coexist. The receipt records the source, category, size and Drive file ID.

An authorized producer must deliver metadata and a lazy content reader. For
ChatGPT, use a Library file explicitly marked as model-generated. For Claude,
match a downloadable file against the outputs of the authorized execution.
Never infer origin from the filename, extension or contents. The React
component's subscription is the entry point for a future host integration.
The bundled preview emits synthetic events on button presses. There are no
connected production subscriptions or background workers in this branch.

The sink uses the existing scoped Drive endpoints, retains resumable session
checkpoints and serializes deliveries by account and source ID. A replay after
completion returns the receipt without checking or restoring the Drive file.
You can delete a delivered file manually. Receipts in the browser-backed
implementation survive reloads on that browser. Before unattended operation
across devices, the host needs a durable account-scoped receipt store and a
source that can retry delivery with the original bytes.

From `apps/web`:

```sh
npm ci
node --test prototypes/assets/catalog.test.mjs
./node_modules/.bin/tsc -p prototypes/assets/tsconfig.json
./node_modules/.bin/astro dev --root prototypes/assets
```

The Google Drive transfer keeps the existing 512 MiB per file limit. Future
integration work includes the deployed Hyperion connection, adapter
credentials and delivery sources. The available Library connector exposes a
generated-file filter, but the RHEA host cannot call it directly. Claude's
file endpoint covers outputs from integrated executions, not all Claude chat
artifacts. The synthetic preview makes no external requests.
