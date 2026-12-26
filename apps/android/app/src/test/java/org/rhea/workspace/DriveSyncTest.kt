package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Test

class DriveSyncTest {
    @Test
    fun sendsOnlyWhatDriveLacks() {
        fun local(id: String, name: String, size: Long) = LocalArtwork(id, "Author (42)", name, size)
        val files = listOf(local("a", "a.jpg", 10), local("b", "b.jpg", 10), local("c", "c.jpg", 20),
            local("d", "d.jpg", 20), local("e", "taken.jpg", 30), local("f", "f.gif", 10),
            LocalArtwork("g", "Downloads", "loose.jpg", 40))
        val hashes = mapOf("a" to "x".repeat(32), "b" to "y".repeat(32), "c" to "z".repeat(32),
            "d" to "z".repeat(32), "e" to "w".repeat(32), "f" to "v".repeat(32), "g" to "u".repeat(32))
        val remote = listOf(
            // Found in another collection under Illusts, with another name.
            RemoteImage("other", DriveItem("r1", "Renamed on Drive.jpg", "image/jpeg", "1", 10, "x".repeat(32)), "Danbooru"),
            RemoteImage("folder", DriveItem("r2", "taken.jpg", "image/jpeg", "1", 99, "q".repeat(32)), "Author (42)"),
        )
        val plan = planDriveSync("account", files, remote) { hashes[it.id] }
        assertEquals(listOf("a"), plan.duplicates.map { it.local.id })
        assertEquals(listOf("b", "c", "f"), plan.upload.map(LocalArtwork::id).sorted())
        assertEquals(listOf("d"), plan.repeated.map(LocalArtwork::id))
        assertEquals(listOf("e"), plan.conflicts.map(LocalArtwork::id))
        assertEquals(listOf("g"), plan.unsorted.map(LocalArtwork::id))
    }

    @Test
    fun readsEverythingUnderIllusts() {
        fun folder(id: String, name: String, parent: String) =
            DriveItem(id, name, "application/vnd.google-apps.folder", null, null, parent = parent)
        fun image(id: String, parent: String) = DriveItem(id, "$id.jpg", "image/jpeg", "1", 1, parent = parent)
        val folders = listOf(folder("top", "Illusts", "drive"), folder("shaft", "Shaft", "top"),
            folder("inner", "Illusts", "shaft"), folder("artist", "Author (42)", "inner"), folder("other", "Photos", "drive"))
        val found = illustsImages(folders, listOf(image("a", "artist"), image("b", "top"), image("c", "other")))
        assertEquals(listOf("a", "b"), found.map { it.item.id })
        assertEquals("Author (42)", found.first().folderName)
    }

    @Test
    fun readsAChecksumOnlyOnceWhileTheFileIsUnchanged() {
        val file = java.io.File.createTempFile("md5", ".tsv").apply { delete(); deleteOnExit() }
        val artwork = LocalArtwork("primary:a\tb", "Author (42)", "a.jpg", 10, modified = 5)
        var reads = 0
        fun HashCache.get(item: LocalArtwork) = hash(item) { reads++; "x".repeat(32) }
        HashCache(file).apply { get(artwork); save() }
        assertEquals("x".repeat(32), HashCache(file).get(artwork))
        assertEquals(1, reads)
        HashCache(file).get(artwork.copy(modified = 6))
        assertEquals(2, reads)
    }
}
