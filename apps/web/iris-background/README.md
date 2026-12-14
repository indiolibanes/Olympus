# Iris background Drive uploads

Direct saves of selected Danbooru and Pixiv originals use a private, SQLite-backed
Durable Object when the host binds it as `RHEA_IRIS_BACKGROUND` and the current
Drive account has a persistent link. The browser submits signed source selections to Pages. Pages verifies them and
sends only the validated source descriptors to the Worker. The browser can close once the server acknowledges the batch. Reopen Iris to see results
or interrupt the remaining files. ZIPs, Pixiv visual substitution, favoriting the
source, and Following exports still use the browser.

Use a separate namespace per host and environment. Workers.dev and preview URLs
are disabled. Test against synthetic data before binding the active Pages project.
The standalone RHEA worker uses the existing full-Drive link configuration and DB.
Private must use its own gateway adapter and persistent account link. Never copy a
browser OAuth cookie into the job. As in the foreground path, Drive destinations
are restricted to the canonical artist folders and their current collection.

A batch is bound to the authenticated subject, linked account and link revision,
and ends no later than the initiating Access session or two hours. The Worker
checks the link again before Drive writes. The cancellation button stops future
files after the current operation finishes. The worker retains the original
reserved Drive ID before writing so a retry can reconcile a lost reply. It
deletes source descriptors as items finish and retains receipts for 24 hours.
A file left without an answer is pending: its reserved ID stays for those 24
hours and the next batch with the same file checks it before writing. After
that, a file with the same name and source MD5 in the folder counts as saved.
Originals with no declared byte count remain available through the foreground path.

Qualified locally with `npm test` in the web app and
`MINIFLARE_DIR=/path/to/miniflare-4 node iris-background/qualify-local.mjs`.
The latter uses real workerd alarms with synthetic provider endpoints, checks
subject separation, and verifies that an ambiguous Drive commit creates a single
file with its original bytes and declared filename.
