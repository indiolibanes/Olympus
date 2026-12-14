# Iris direct Drive upload recovery

Base: `7a85573` (stage 1 safety net merge).

Intent: preserve the current Iris selection and IndexedDB checkpoints when a
direct Drive export loses its source connection. Bound the amount of image
data examined on the host and avoid unnecessary browser work. Keep the scope
on the existing upload flow outside the React migration.

Baseline: the web suite passed 635 tests with one native HTMLRewriter skip.
The web build, MTProto suite and local MCP test passed.

## Findings and correction

- The published Private mirror still uses the previous Iris flow. The reported
  `503` could not be attributed to an upstream request or a Worker limit
  without production telemetry.
- The previous image proxy copied the entire first data block before checking
  its signature. A valid 1.5 MB Pixiv original split after the first two bytes
  returned `413` with the old code. The corrected proxy examines at most 64
  bytes and delivers the original bytes intact. An invalid payload still
  returns `415`.
- Direct uploads leave the original that encountered persistent transient errors
  pending. Image, archive and upload requests have bounded waits. The existing
  Drive file reservation and receipt are reused after an interrupted write.
- Direct uploads skip the ZIP checksum for non-Pixiv images. The existing
  background upload path can handle eligible native Pixiv batches even when
  the hidden Danbooru comparison option is still selected.

## Verification

- Web suite: 636 passed and one known HTMLRewriter skip. The MTProto suite
  passed 260 tests and the local MCP test passed. The Iris typecheck and web
  build passed.
- Chromium with synthetic data: a persistent `503` paused the batch after the
  first original. After reloading with the pre-hotfix checkpoint format, Iris
  fetched only the remaining two originals and confirmed three unique uploads.
  The suite also covers the existing 160-file ZIP checkpoint and native Pixiv
  dispatch to the background queue.
- Local workerd: direct streaming preserved all bytes of the 1.5 MB fixture.
  The background alarm preserved its name and bytes, isolated subjects, and
  recovered after an uncertain Drive commit.

The test suite used synthetic sources and a simulated Drive. Android hardware,
live Google OAuth and the hosted error were outside the verification. Publishing
the change requires a separate update of the Private mirror.
