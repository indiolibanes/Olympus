# Stage 3 continuation after PR #255

Base: `37dee3a421760f02526e70ba9d0c4b1f8b1618c2`.
Recovery source: `52adf6bdecf524d0bdfbb8dd63b95845c2de5223`.

Recover only the remaining shell units: face and appearance startup,
Operations Center, Activity, and Assistant/MCP. Preserve the navigation
already integrated through S3-R03 and the Stage 4–7 implementation on main.
Keep the superseded D7 candidate immutable. Rebuild the shared chunk inventory
from the candidate and compare visual output against the pinned reference.

## Reconciliation

The selected product and test commits were cherry-picked with their original
provenance. The route suite keeps the post-255 pending-Assistant regression
and adds the recovered unit scenarios. The lazy Assistant mount uses the
typed controller and the current main view activation. The existing Stage
4–7 modules and upload path are unchanged. The R08 consent coverage and the
first-account Activity correction are both present.

## Qualification

- Tested source and chunk inventory: `832c03963a326bf51e0fe4159275340f089c10f3`,
  tree `3b8c32d77545689f4b643b508f4e51df4d240384`.
- Main and candidate: Web 709 passed, one native HTMLRewriter skip and zero
  failures. Adapter 260/260, MCP 1/1 and build passed. Both candidate
  typechecks passed.
- Chromium 153.0.8010.12 and Playwright 1.63.0, with the workflow's pinned
  browser and font fingerprints: 97 image states and two redirects passed.
  The resulting visual manifest is identical to the committed reference.
  All 11 outputs passed routes and CSP at 390 and 1200 px, including the
  recovered shell scenarios. Lazy checks passed 22 initial visits and eight
  first uses. All 11 storage flows matched.
- Compared against the current main build: 78 assets, 11 routes and 20 dynamic
  targets. Only Activity, Operations Center, the workspace entry and the
  Assistant chunk changed. The route and import graphs match after renaming
  those generated filenames.
- Synthetic mirror upgrade and rollback: 273 to 275 to 273 files. Both
  verifiers passed and all 18 host-owned files and the rollback stamp matched.
- Independent review and actual GitHub Actions on the published candidate
  remain pending. Live OAuth, Private, real BFCache and devices were not tested.

## Recovery

Requires the main commit identified at the top of this log.

```sh
git bundle verify /path/to/RHEA-S3-POST-255.bundle
git fetch /path/to/RHEA-S3-POST-255.bundle refs/heads/candidate/s3-shell-continuation:refs/heads/recovery/s3-post-255
git fsck --full --strict
```
