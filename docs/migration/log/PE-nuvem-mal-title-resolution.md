# PE — Nuvem metadata resolution (2026-12-27)

Intent: distinguish missing MAL metadata from image failures, resolve explicit alternate film titles without crossing editions, and cover the matching rules with regression tests. Do not modify Telegram files or production bindings from the code change.

Baseline: isolated series catalog tests passed (8/8). Full checkout is blocked by repository network access; full build and service verification remain pending.

Changes: explicit Rebuild film identities shared by MAL lookup and Telegram index; only exact edition matches; group the recognized films while retaining separate entries. Bounded alternate-title lookup uses existing indexed aliases, and the known Garupa Pico Oomori spelling is normalized.

Focused tests: 11/11 passed after the change, including cross-edition rejection, synthetic file-to-cover assignment and alternate-name lookup. Full web/MTProto/MCP suites, build, screenshot review and live Telegram file verification are pending. No production deployment or merge authorized.

Follow-up: expanded explicit identities to all four films, including home-video version numbers and English release-title prefixes. Synthetic fixtures test the two distinct releases of the third film and disambiguate the fourth from the third. Film entries sort by their film number even when a sheet is absent. Focused tests remain 11/11. Catalog reference data was inspected privately; the live source comparison could not be fully verified, and no private filenames or identifiers are committed.
