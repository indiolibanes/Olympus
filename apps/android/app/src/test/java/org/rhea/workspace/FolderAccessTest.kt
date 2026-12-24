package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Test

class FolderAccessTest {
    @Test fun distinguishesDeniedAndPartialGrants() {
        assertEquals(FolderAccess.NONE, FolderAccess.evaluate(false, false, false, false))
        assertEquals(FolderAccess.READ_ONLY, FolderAccess.evaluate(true, false, true, true))
        assertEquals(FolderAccess.WRITE_ONLY, FolderAccess.evaluate(false, true, true, true))
    }

    @Test fun reportsSavedOnlyAfterPersistedReadWriteAndSavedSelection() {
        assertEquals(FolderAccess.NOT_PERSISTED, FolderAccess.evaluate(true, true, false, true))
        assertEquals(FolderAccess.NOT_SAVED, FolderAccess.evaluate(true, true, true, false))
        assertEquals(FolderAccess.SAVED, FolderAccess.evaluate(true, true, true, true))
    }
}
