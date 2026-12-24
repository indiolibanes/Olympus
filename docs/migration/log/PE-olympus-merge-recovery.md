# Olympus merge recovery — 2026-12-24

Base: `e6cc104` (PR #319 after #314). Owner explicitly authorized repair, integration and publication when validated.

The Android branch merge `09f56ac` lost the generated build constant, rolling version code and Arca editing/quick-note implementation. Restore those sections from `9c6c029` without reverting biometrics, translation or version 0.0.4-alpha. Verify the compiled APK identity/version/signature before publication. The existing stable signing key remains a prerequisite; do not generate a replacement.

Wallpapers: use only already-owned Drive originals and user-selected device files. Providers are metadata-only (character labels, favorites, classification). Age classifications are advisory; manual review, swap and removal determine the ZIP. No provider media downloads or uploads of local image bytes. Unknown classifications remain visible. Add synthetic regression coverage and check the actual combined chunk and screenshot references.

Baseline reproduced: 760 web tests passed (one skip), 264 adapter tests, MCP and types/build passed. Android CI failed on the two unresolved references; the rolling publication failed before build because its signing key was missing. The chunk reference was stale.

Candidate validation: 762 web tests passed, one existing skip; 264 Telegram adapter tests, MCP smoke, 8 Shaft CLI tests, Iris/UI typechecks, all 15 build outputs, and four synthetic wallpaper browser cases (390 and 1200 px, local-only and combined origins) passed. The synthetic ZIP entries matched the original bytes. Android debug CI passed ([run 51600347805](https://github.com/indiolibanes/Olympus/actions/runs/51600347805)); the stable release still requires the existing signing key.

Canonical references were captured in the repository's pinned browser/container, with the original production build flags, on the isolated diagnostic branch ([run 51600422597](https://github.com/indiolibanes/Olympus/actions/runs/51600422597)). All 99 screenshots were stable; 95 were byte-identical to the prior reference. Four small, visually reviewed raster differences affect the Iris filter card (initial, error and offline mobile cases, 0.372% of pixels each) and the long desktop action area (0.152%). No case, viewport, region or promotion metadata changed. All previous and candidate PNG hashes were verified; the candidate chunk manifest (97 assets, 15 routes, 4 deferred) was byte-identical to the locally generated production-flag manifest. Promote these observed references verbatim, with no test removed or threshold relaxed. The normal PR gate must run against these references.

No private account, real Drive collection, phone storage or signed upgrade was exercised. The provider restriction is limited to wallpaper curation; other Iris archive tasks retain their existing behavior.
