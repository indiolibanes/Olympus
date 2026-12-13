# Asset catalog prototype

A React and TypeScript prototype kept outside the shipping Astro routes and the
active migration stage. It reuses RHEA's file queue and existing endpoints.
The preview supplies an in-memory Drive substitute and makes no Drive requests.

From `apps/web`:

```sh
npm ci
./node_modules/.bin/tsc -p prototypes/assets/tsconfig.json
node --test prototypes/assets/catalog.test.mjs
./node_modules/.bin/astro dev --root prototypes/assets
```

Pick local files, review their categories and add context before confirming.
The destination layout is the app-managed Drive workspace, `Acervo de assets`,
project, dated batch, and category. The original binaries are uploaded intact.
A JSON index records the planned paths, sizes, source timestamps and notes.
The upload queue shows the actual outcome separately. The catalog does not
unpack archives, inspect prompt contents, delete items, or overwrite collisions.
Filename hints are editable and never establish that two files are duplicates.

For future host integration, `mountCatalog` accepts an injected fetcher. The
real transport uses RHEA's scoped Drive API and checks the signed-in queue
owner and linked account. There is no production entry point in this branch.
The full Drive link used by Hyperion is a separate authorization path and has
not been exercised by this prototype. Do not mount the component in a shipping
route until the target host and destination have been checked.

The current RHEA transport accepts files up to 512 MiB. It retains at most
48 MiB per file and 128 MiB total in the browser for tab reload recovery.
Larger files need the tab to remain open. Recovering larger uploads after a
reload, comparing content hashes across batches, importing Library exports
without manual selection, and searching all completed batches are follow-up
work.
