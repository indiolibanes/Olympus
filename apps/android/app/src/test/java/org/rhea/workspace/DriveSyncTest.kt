package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Test

class DriveSyncTest {
    @Test
    fun sendsOnlyWhatDriveLacks() {
        fun local(id: String, name: String, size: Long) = LocalArtwork(id, "Author (42)", name, size)
        val files = listOf(local("a", "a.jpg", 10), local("b", "b.jpg", 10), local("c", "c.jpg", 20),
            local("d", "d.jpg", 20), local("e", "taken.jpg", 30), local("f", "f.gif", 10))
        val hashes = mapOf("a" to "x".repeat(32), "b" to "y".repeat(32), "c" to "z".repeat(32),
            "d" to "z".repeat(32), "e" to "w".repeat(32), "f" to "x".repeat(32))
        val remote = mapOf<Pair<Boolean, String?>, List<RemoteImage>>((false to "42") to listOf(
            RemoteImage("folder", DriveItem("r1", "Renamed on Drive.jpg", "image/jpeg", "1", 10, "x".repeat(32))),
            RemoteImage("folder", DriveItem("r2", "taken.jpg", "image/jpeg", "1", 99, "q".repeat(32))),
        ))
        val plan = planDriveSync("account", files, remote) { hashes[it.id] }
        assertEquals(listOf("a"), plan.duplicates.map { it.local.id })
        // The GIF belongs to the animation branch, which has no copy.
        assertEquals(listOf("b", "c", "f"), plan.upload.map(LocalArtwork::id).sorted())
        assertEquals(listOf("d"), plan.repeated.map(LocalArtwork::id))
        assertEquals(listOf("e"), plan.conflicts.map(LocalArtwork::id))
    }
}
