# S6 — Acervo and image catalog contracts

Stage 6 starts at the Stage 5 merge. Astro owns the route shells,
settings initialization, CSP and stylesheet order on Acervo, Image
Catalog and Iris Acervo. Iris Acervo reuses the Stage 4 Explorer.
The Acervo redirect and organized fallback continue to use the
Stage 5 contracts.

## Published Acervo

- The published collection still requires its host flag and an
  authorized response. Only the supported initial 404 response
  selects the organized fallback. Search, letter, category, origin,
  cursor, status messages and Operations Center integration remain
  under the existing controller. Free-text search is removed from
  browser history. The current response wins after each asynchronous
  boundary, including loading the result renderer.
- Keep the collection hierarchy, insertion order, occurrence
  descriptions, status details and the authorized Telegram link
  check. Synthetic occurrences display a label in place of a link.
  Render all metadata as literal text. Keep button focus, disclosure
  labels and `aria-expanded`/`aria-controls` associations. An append
  keeps the open disclosures. A fresh search, access error or pagehide
  clears the list. A restored page issues a fresh authorized request.
- Mount the React result renderer on the existing results list when
  the first non-empty authorized response arrives. Denied, empty and
  fallback responses continue to work without loading that renderer.
  Qualify published and fallback paths at both widths and compare
  captures against the Stage 5 interface.

## Image Catalog and Iris Acervo

- Preserve the listing, Drive links, refresh and pagination, source
  text and current access checks. Preserve the document and preview
  lifetimes across dismissal and navigation. Model controls and local
  review keep their existing file formats, limits and cancellation.
- Character candidates keep their text links and optional reference
  selection. Visual ranking stays conditional on a source image and
  available reference images. Verify outdated query, reference and
  preview results at async boundaries before rendering or selecting.
- Keep MediaPipe embeddings and ONNX tagging lazy in Image Catalog
  and the shared Drive/Acervo recognition flow. Keep `connect-src`
  unchanged. Check canvas helpers against their existing consumers
  and verify first use with synthetic model responses. Existing local
  stores and host-owned files stay under their current contracts.
