# Pre-alpha — Olympus MCP module separation

Base: 03570168943e8d10db58ddc606e952ab5d5d8e0b

Owner clarified that the assistant connection is Olympus MCP: RHEA accesses the authorized Olympus folder; Hyperion accesses the separately authorized Google Drive account. The current active connector exposes only RHEA tools. This correction is independent of Android PR #293 and does not rename the APK or publish a release.

The existing gateway already contains an opt-in external read pilot. Expose a distinct Hyperion namespace without changing the OAuth issuer/resource, stored RHEA or Relay scopes, credentials, or RHEA write boundaries. Eligible private owners can diagnose Hyperion availability; actual metadata reads require the separate owner/grant/account/client/resource/scope-bound, unexpired approval and a verified independent read-only Google credential. Never use a browser full Drive write token or a RHEA organization grant to authorize these reads. Provide bounded metadata list/search/lookup, optional checksums and dimensions for illustration indexing. Do not claim the visual comparison or upload integration is complete. New tools cannot write Drive files.

Baseline Android PR #293 head 74e15eaa6ca5d7c186d4eccb69f6314708b2bbd2: Android and Web/MCP CI passed; UI safety net retains pre-existing CSP/chunk failures. Local Node installation is unavailable. Run full repository web/MCP CI after this change, including synthetic authorization boundary tests. Live Google OAuth, actual connector tool refresh, Worker staging, Drive comparison and device testing remain required. No production deployment or merge without owner authorization.
