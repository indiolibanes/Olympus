# PE-Android-02 — Shaft filename recognition

Base: 03570168943e8d10db58ddc606e952ab5d5d8e0b

Intent: repair timestamped manual Pixiv filenames and stage safe, metadata-backed local filename normalization before broader image-recognition and pre-upload deduplication work.

The existing canonical Shaft fixtures use a title followed by artwork ID and page number. The owner's Drive library is outside the authorized MCP root; actual library filename parity remains an acceptance gate. Do not rename arbitrary files, infer a multi-page index from a timestamp, overwrite a destination, or write to the live Drive.

Baseline: Android debug and Web/MCP passed for the preceding alpha. UI safety net has pre-existing CSP/chunk failures. Local SDK and Git network access are unavailable; use the repository's CI and synthetic fixtures. No merge without owner authorization.

## Implementation

- Recognize manual `illust_<artwork ID>[_pN]_<date>_<time>` names before generic numeric suffixes on Android, web and the migration CLI.
- Android: resolve verified Pixiv title, author and page count; retain existing author cache and migrate its schema.
- Preview the provisional canonical filename `Title ID pN.ext`, following repository fixtures. Only assign p0 automatically for verified single-page works. Keep ambiguous, unavailable, unrecognized, or conflicting rows at source. Allow rename-only or organization by author, using the existing Android SAF grant.
- Synthetic tests include 7,341 entries, collision handling, malformed names, page bounds and previews.
- Android debug candidate 0.0.2-alpha; no release or merge from this phase without owner approval. Platform/SAF execution on a device, actual Drive naming parity, visual recognition for unidentified files and pre-upload cross-provider deduplication remain pending.
