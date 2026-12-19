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

## M-02 implementation scope

The existing records have no verified Access owner field. Preserve them in
place as quarantined data. The application opens only owner-partitioned
Iris stores. A later recovery procedure can import records backed by
verified provenance. Knowing a Google account, file name, or origin is
insufficient to assign ownership to an entire legacy database.

| Legacy name relative to the host storage prefix | Content |
| --- | --- |
| `-iris-learning` | IndexedDB lessons |
| `-iris-shaft` | IndexedDB entries and metadata |
| `-iris-zip` | IndexedDB checkpoint plan, state and entries |
| `-iris-downloads` | IndexedDB download and curation history |
| `-iris-following-v1` | Web Storage follows |
| `-iris-other-names` | Web Storage alias lookups |
| `-activity` | IndexedDB Iris journal records and transfer receipts |

The existing Drive activity journal has a separate contract. Iris uses both
the verified Access owner partition and its existing Google account keys
for Drive activity and receipts. A document uses a single Access owner
for its lifetime. Check identity again on return to the tab and while it is
visible. On loss of verification, the current document is invalidated and
reloaded. All protected storage requires an online status response at startup.

The browser origin continues to define the boundary for local storage.
This design isolates normal use of the app by multiple signed-in people
sharing a profile. Access to the browser profile itself still grants
access to its storage files.

## Legacy recovery boundary

The existing archive check authenticates a source selection for the Access
subject, with a limited lifetime. It does not attest to the checkpoint's
complete plan or the bytes already in IndexedDB. This applies in particular
to prepared entries that used an alternate Pixiv original. A valid token in
one row cannot authorize copying the whole ZIP. Similarly, a Drive account
match identifies the destination account and supplies no proof of the Access
owner who created a receipt.

Recovery must establish provenance for each imported unit before displaying
or copying it. A previously verified per-owner archive could be restored
with a transaction that commits the plan, state, entries and import marker
together. The current legacy format supplies no such archive. Existing
lessons, follows, search aliases, activity and receipts remain in their
original stores. This preserves the data for recovery with external evidence
of provenance, if available.

An independent rollout check should include a delayed status response
captured under the previous owner, a peer announcement after an account
change, and a late attempt to persist data. Recheck the status contract on
the target Private host and use a rollback candidate that retains the
owner gate. A peer announcement suspends the previous view and synchronous
owner-key access until the server reconfirms the same owner or the page reloads. Qualify physical Android WebView with its own browser storage.
