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

    private class Folder(val name: String, val inside: List<Folder> = emptyList())

    private fun found(vararg top: Folder) =
        artistFolders(top.toList(), Folder::name, { true }, Folder::inside).map { it.name }

    @Test fun artistFoldersAreFoundThroughShaftContainers() {
        val artist = Folder("Aatrox (67785602)")
        assertEquals(listOf(artist.name), found(artist))
        assertEquals(listOf(artist.name), found(Folder("illusts", listOf(artist))))
        assertEquals(listOf(artist.name), found(Folder("Shaft", listOf(Folder("Illusts", listOf(artist))))))
        assertEquals(listOf(artist.name), found(Folder("ShaftImages", listOf(artist))))
    }

    @Test fun unrelatedFoldersAreNotSearched() {
        assertEquals(emptyList<String>(), found(Folder("Camera", listOf(Folder("Aatrox (67785602)")))))
    }
}
