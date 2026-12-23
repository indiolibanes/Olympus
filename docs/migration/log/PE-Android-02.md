# PE-Android-02 — Shaft filename recognition

Base: 03570168943e8d10db58ddc606e952ab5d5d8e0b

Intent: repair timestamped manual Pixiv filenames and stage safe, metadata-backed local filename normalization before broader image-recognition and pre-upload deduplication work.

The existing canonical Shaft fixtures use a title followed by artwork ID and page number. The owner's Drive library is outside the authorized MCP root; actual library filename parity remains an acceptance gate. Do not rename arbitrary files, infer a multi-page index from a timestamp, overwrite a destination, or write to the live Drive.

Baseline: Android debug and Web/MCP passed for the preceding alpha. UI safety net has pre-existing CSP/chunk failures. Local SDK and Git network access are unavailable; use the repository's CI and synthetic fixtures. No merge without owner authorization.
