# Account isolation for local Iris records

M-02 requires a separate storage migration. Today a shared browser profile
can expose local lessons, ZIPs, Shaft metadata and unscoped activity across
sessions. The full Drive restriction does not protect that local data.

Use the verified status response's opaque queueOwner as the partition key.
Wait for it before opening a partition. Invalidate open handles, pending
reads, background writes, object URLs and visible state on logout or owner
change. Check the current owner again after asynchronous work. Keep Drive
receipts bound to their existing account in addition to the owner.

Inventory the legacy learning, ZIP, Shaft, download history and activity
stores before migration. Keep unattributed data isolated. Never assign it
to the first person to sign in. Require verified ownership before importing
a record. Keep unverifiable records in quarantine for explicit recovery.
Copy each ZIP plan, state and its entries as a unit under the existing
lock. Verify counts, identities and bytes before marking a copy complete.
Use a durable per-store migration marker to resume interrupted copies.
Keep legacy data intact through validation. Rollback must keep the
partition gate active and prevent older tabs from writing to shared stores.

Before rollout, exercise two owners sharing one profile, offline startup,
logout during writes, concurrent tabs, quota failure, restart and rollback.
Verify that each owner can resume their own partial ZIP, with no duplicate
downloads, and cannot list the other's lessons, history, files or receipts.
