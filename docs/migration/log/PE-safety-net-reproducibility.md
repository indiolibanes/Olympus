# Olympus UI safety-net reproducibility — 2026-12-24

Base `3280128` (merged PRs #331, #332, #333). The current main is distinct from PR #330;
this correction does not merge that feature branch or change product code.

## Reproduction

PR #331 run [51604482959](https://github.com/indiolibanes/Olympus/actions/runs/51604482959)
and PR #332 run [51605526613](https://github.com/indiolibanes/Olympus/actions/runs/51605526613)
failed exact chunk comparison and Iris visual comparison. Functional web/MCP checks passed.
A Node 24.24.0 production-flag build of current main emitted 97 assets (old reference 96),
15 routes, 24 import edges and the same four deferred modules. Nine paths were added, eight
removed, seven route lists changed, and the existing asset digests and dynamic import
edges remained unchanged. Total raw/gzip/Brotli bytes decreased by 16,011/6,395/5,897.

[Independent renderer experiment 51608053487](https://github.com/indiolibanes/Olympus/actions/runs/51608053487):
three pinned runners, two captures per configuration. The original configuration
reproduced cross-run differences. Software-compositor and synchronous configurations
also differed between hosts; do not promote them. One original desktop long case
produced an unfinished first frame (41,304 changed pixels; a missing transfer-dock tile);
the next four frames were identical to the committed canonical image. Local alternate
Chromium reproduced the same first-frame pattern. That incomplete PNG is excluded from
the reference and retained only in diagnostic evidence.

The complete original-renderer captures provide the canonical and one alternate for
five cases: mobile initial/error/offline filter borders (4,901 changed pixels each),
desktop long button text (1,637), and mobile long transfer text (17,421). Each pair was
visually inspected, the PNG SHA-256 verified, and route/title/region/size/environment
metadata checked. No other case is exempted from exact comparison.

## Change and controls

One fixed, recorded setup frame for desktop Iris long before five strict measurements;
no digest-based retries. The exact alternate digest is bound to the canonical and
environment. Every other digest, route/title/size/region change, unknown case, stale
binding or incomplete render still fails. The classifier recomputes the matching
decision and verifies accepted PNGs; a title mutation remains detected even when an
approved Iris alternate is present.

Chunk inventory promotion is separate from renderer correction. The normal workflow
now emits a review-only, non-overwriting candidate after structural checks on non-probe
runs; exact comparison still fails on a difference. Synthetic tests demonstrate a
changed asset and eager deferred asset are rejected and the reference is untouched.

Local baseline: 760 web passed/1 pre-existing skip, 264 Telegram adapter passed, MCP 1
passed, 15-page build. Candidate: 761 web passed/1 skip, typechecks and build passed.
No credentials, user files, real services, device tests or production changes involved.
