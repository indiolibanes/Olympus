package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DriveCrossTest {
    private fun image(id: String, size: Long, md5: String?, width: Int? = 100, height: Int? = 200,
        mime: String = "image/png") = CloudImage(
        DriveItem(id, "$id.png", mime, "1", size, md5, width = width, height = height), "folder", "Artist")

    @Test
    fun matchesByContentThenOffersSameSizePictures() {
        val pixiv = listOf(image("p1", 10, "a".repeat(32)), image("p2", 20, "b".repeat(32), 300, 400))
        val booru = listOf(
            image("d1", 10, "a".repeat(32)),
            image("d2", 15, "c".repeat(32), 300, 400),
            image("d3", 15, "d".repeat(32), 1, 1),
            image("d4", 15, "e".repeat(32), mime = "image/gif"),
        )
        val (matches, candidates) = planCross(pixiv, booru)
        assertEquals(listOf("p1" to "d1"), matches.map { it.pixiv.item.id to it.booru.item.id })
        assertTrue(matches.single().identical)
        assertEquals(listOf("d2"), candidates.map { it.booru.item.id })
        assertEquals(listOf("p2"), candidates.single().others.map { it.item.id })
    }

    @Test
    fun acceptsCompressionNoiseButNotAChangedDetail() {
        val original = IntArray(100) { 0x808080 }
        assertTrue(samePicture(original, IntArray(100) { 0x828282 }))
        assertFalse(samePicture(original, original.copyOf().also { it[5] = 0x000000 }))
        assertFalse(samePicture(original, IntArray(100) { 0x909090 }))
    }

    @Test fun aLooseShaftFileIsNotTheSortedCopy() {
        fun image(folder: String) = CloudImage(DriveItem(folder, "a.jpg", "image/jpeg", "1", 10, "0".repeat(32)),
            folder, folder)
        val loose = CrossMatch(image("Danbooru"), image("jourming"), identical = true)
        assertEquals(CrossAction.KEEP_BOORU, loose.action)
        assertEquals("jourming", loose.keeper.folderName)
        assertEquals(CrossAction.MOVE_TO_ARTIST, loose.copy(owner = PixivArtist("7", "Artist")).action)
        val named = CloudImage(loose.pixiv.item.copy(name = "123_p0.jpg"), "Illusts", "Illusts")
        assertEquals(CrossAction.KEEP_PIXIV, loose.copy(pixiv = named).action)
        val sorted = image("Artist (7)")
        assertEquals(CrossAction.KEEP_PIXIV, CrossMatch(sorted, image("jourming"), identical = true).action)
        val (matches, _) = planCross(listOf(image("Danbooru"), sorted), listOf(image("jourming")))
        assertEquals("Artist (7)", matches.single().pixiv.folderName)
    }
}
