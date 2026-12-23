# Web implementation

`dist/web/olympus-tokens.css` carries the semantic colours, status colours and the new scales.
Its colours equal the current `tones.css` and `views.css`, so adopting it changes no colour. It
does not carry the effect tokens (`--rhea-band`, `--rhea-glow`, `--view-sky-*`, `--gd-*`,
`--telegram-fill*`); those stay where they are.

Import it after `tones.css` and `views.css` only once their colour blocks have been removed.

| Step | Files | Change | Closes |
| --- | --- | --- | --- |
| 1 | `tokens.css`, `styles.css`, `tones.css` | Add the space, radius, type and motion variables. Keep old names as aliases. Remove the duplicate `--font-heading`, the Source Serif face and the three unreachable palettes. | W9, W10 |
| 2 | `operations/OperationsCenter.astro` | Replace literal greens with `--color-surface-container`, `--color-text-primary`, `--color-outline`, `--color-accent`; keep fallbacks. | W1 |
| 3 | all CSS | Replace literal durations and curves using the table in [motion.md](motion.md). | W7 |
| 4 | all CSS | Radius to `--radius-tag/control/surface/dialog/pill`; breakpoints to 40rem, 60rem, 90rem, checking each layout. | W8 |
| 5 | focus rules | One ring: `var(--focus-width) solid var(--color-accent)`. Keep the Meu Drive yellow ring only if the owner asks. | W12 |
| 6 | `cloud/cloud.css` | Use the Telegram module tokens; keep the file-type colours `--tc-*`. | W11 |
| 7 | module page headers | Apply the header anatomy in [components.md](components.md). | W2, W6 |
| 8 | catalog, RHEA page, appearance control | Add navigation to the catalog; load `settings.js` on `/olympus/rhea`; offer the tone picker wherever the sidebar exists. | W4, W5 |
| 9 | `PublishedCollection.astro`, `published-collection.ts` | Translate, if the owner confirms W3 is not intentional. Update the smokes that match these strings. | W3 |

## Constraints

- `src/rhea`, `public/rhea-ui` and `src/pages/olympus` are mirrored (`ui-mirror.json`). Do not
  rename, move or convert host-owned files, and run the mirror check after each step.
- Keep class names, ids, routes, storage keys and CSP. `settings.js` keys do not change.
- Steps 1 and 3 should leave screenshots equal except for motion. Steps 4, 7 and 8 change pixels:
  regenerate the goldens through the `ui-safety-net` workflow with `update_screenshots`, and
  review every image.
- `tests/rhea-view-colors.test.mjs` reads `views.css`. If module colours move, point it at the new
  file without relaxing a ratio.
