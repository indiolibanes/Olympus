# Olympus merge recovery — 2026-12-24

Base: `e6cc104` (PR #319 after #314). Owner explicitly authorized repair, integration and publication when validated.

The Android branch merge `09f56ac` lost the generated build constant, rolling version code and Arca editing/quick-note implementation. Restore those sections from `9c6c029` without reverting biometrics, translation or version 0.0.4-alpha. Verify the compiled APK identity/version/signature before publication. The existing stable signing key remains a prerequisite; do not generate a replacement.

Wallpapers: use only already-owned Drive originals and user-selected device files. Providers are metadata-only (character labels, favorites, classification). Age classifications are advisory; manual review, swap and removal determine the ZIP. No provider media downloads or uploads of local image bytes. Unknown classifications remain visible. Add synthetic regression coverage and check the actual combined chunk and screenshot references.

Baseline reproduced: 760 web tests passed (one skip), 264 adapter tests, MCP and types/build passed. Android CI failed on the two unresolved references; the rolling publication failed before build because its signing key was missing. The chunk reference was stale.
