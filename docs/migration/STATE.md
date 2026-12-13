# Migration state

Stage: 1 — `chore/ui-safety-net`

Status: in progress (S1-R04 audited and corrected; stage 1 still open)

Last good commit: `f6086fd938e78b832500964b75c8239c464b3e8d` (verified parent of the documentation-only close; resolve the close with `git log -1 --format=%H -- docs/migration/log/S1-R04.md`).

Done: S1-R01 to S1-R04 and the S1-R04 audit (`audit/S1-R04.md`).

Next action: S1-R05 — Íris and remaining flows: `/rhea/iris` states, Íris pagination and ZIP resume at both widths, corrections and lessons surviving reload, upload queue and reload recovery at both widths. Then S1-R06 identity and storage, S1-R07 screenshots and chunks, S1-R08 CI, S1-R09 close.

Broken or unverified: product findings L1 (`/rhea/library#K` is cleared on load) and L2 (focus lost after Escape on the staging preview) await an owner decision; catalog breadcrumb overflow and Acervo free-text history from S1-R03 remain open. `fix/mtproto-test-determinism` does not exist yet. Screenshots, identity, storage, CI, Private, live services and Android hardware unverified.

Tests: Node 24.24.0 — web 620 pass, 1 skipped; build, Iris typecheck, adapter 260/260, MCP 1 and all six ui smokes pass; `ui-flows-smoke.py` 3 of 3 with 28 contexts.
