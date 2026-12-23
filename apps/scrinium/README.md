# Olympus · Scrinium Scriptorium

This directory is the canonical standalone editor source for Olympus. The
portfolio is the public entry point; the authenticated editor is served by
the dedicated `olympus-scrinium-qa` Worker on
`https://olympus.indiolibanes.dev/rhea/scrinium/web/`. It is not part of
the public Pages asset directory. No Private or Share deployment is required.

The Worker validates Access JWTs before serving allowlisted static assets.
Preserve the current two Worker routes, existing Access configuration and
CSP. The OAuth scope remains `drive.file`. The public OAuth client ID,
default vault name and expected Access issuer are supplied externally
at build time, never committed. No user vault contents or credentials
belong here.

## New revision limit

The limit is 100 MB (100,000,000 bytes of archive entries including the
revision manifest). The encrypted container has framing overhead.
Only new publications are subject to the decimal cap; the byte-identical
legacy reader still opens existing binary-limit revisions. Never delete,
overwrite or rewrite a Drive revision. Uploads exceeding 5 MiB use
resumable chunks. The browser requests Google's non-redirect progress
acknowledgement and never invents progress or a receipt.

The Obsidian plugin version remains 0.5.2. The editor uses the same
.zip.age format, profile and revision metadata.

## Build and qualification

From this directory:

```sh
python3 edge/build.py /tmp/scrinium-synthetic --synthetic
node --test --test-force-exit edge/*.test.* tests/*.test.*
```

For an authorized deployment, use the existing configuration provided by
the operator (the current public OAuth client ID, optional default vault
name, and Access issuer). Build with `python3 edge/build.py <fresh-output>`
and `python3 edge/build-worker.py <worker-output>`. Generate a static asset
manifest with `edge/manifest.mjs` and the pinned Wrangler-compatible BLAKE3
algorithm. Deploy only the dedicated Worker, with the existing bindings
and runtime settings, through the version and deployment APIs. Verify the
active version and retain the previous version for rollback. Do not change
the portfolio, Pages, Private, Share, OAuth grant or redirect configuration.

Source lineage: Scrinium Scriptorium fixes from Horologiarius PR #516.
The original runtime.js, session.js and real-transport.js are preserved.
