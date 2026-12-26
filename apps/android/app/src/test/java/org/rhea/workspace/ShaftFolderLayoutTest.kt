package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShaftFolderLayoutTest {
    @Test fun preservesExistingPicturesMigration() {
        assertTrue(usesLegacyShaftLayout("com.android.externalstorage.documents", "primary:Pictures", true))
        assertTrue(usesLegacyShaftLayout("com.android.externalstorage.documents", "1234:Pictures", true))
    }

    @Test fun arbitraryFoldersAreTheirOwnSource() {
        for (id in listOf("primary:Download/Illustrations", "primary:Pictures/ShaftImages", "1234:Art", "primary:Pictures/Pixiv")) {
            assertFalse(usesLegacyShaftLayout("com.android.externalstorage.documents", id, true))
        }
        assertFalse(usesLegacyShaftLayout("com.android.externalstorage.documents", "primary:Pictures", false))
        assertFalse(usesLegacyShaftLayout("com.example.documents", "primary:Pictures", true))
    }
}
