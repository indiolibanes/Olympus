# Letter reorganization from the Android app

Problem: the app could not finish reorganizing a letter. The preparation stopped when `[NEW]` already had publications, so the reader's authorized rewrite was never reached. Files that existed only in a destination sent the owner to the web page. The letter review stayed at "history" when the forum directory paging or total did not add up.

Changes:

- The preparation keeps going when the destination is occupied and reports `occupied`. The durable check still reads the destinations and deletes nothing without authorization.
- When files exist only in a destination and the account may clear it, the check offers `backup`. The authorization then forwards those files into the current letter topic. It deletes nothing and starts no reconstruction: the check ends with `backedUp` and the letter must be prepared again.
- The letter review confirms a doubtful directory read with one title search for the letter. A total that changes between pages, or more topics than the total, still keeps cleanup closed.
- The app offers the safety copy, "prepare again", and a result check from the finished copy.

Not verified: live Telegram behaviour and the screens on a device.
