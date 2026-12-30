package org.rhea.workspace

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class IrisMetadataTest {
    private val folderType = "application/vnd.google-apps.folder"
    private val pixiv = IrisMetadataTarget(
        DriveItem("file-pixiv", "123456_p2.png", "image/png", "17", 500, parent = "shaft-artist"),
        DriveItem("shaft-artist", "Artist (42)", folderType, null, null), "Illusts/Shaft/Illusts/Artist (42)",
    )
    private val danbooru = IrisMetadataTarget(
        DriveItem("file-booru", "download.png", "image/png", "21", 750, parent = "booru-artist"),
        DriveItem("booru-artist", "Another artist", folderType, null, null), "Illusts/Danbooru/Another artist",
    )

    private class Provider : IrisMetadataGateway {
        val inspected = mutableListOf<IrisMetadataTarget>()
        val saved = mutableListOf<IrisMetadataRow>()
        var paused = false
        var staleAccount = false

        override suspend fun preview(target: IrisMetadataTarget): IrisMetadataRow {
            inspected += target
            val isPixiv = target.folder.id == "shaft-artist"
            if (!isPixiv && paused) throw NativeApiError(429, "A fonte pediu uma pausa.")
            return IrisMetadataRow(target, IrisMetadataStatus.READY,
                if (isPixiv) "Moon 123456_p2.png" else "Cloud [654321].png",
                source = if (isPixiv) "https://www.pixiv.net/artworks/123456" else "https://danbooru.donmai.us/posts/654321",
                token = target.file.id + "-fixture")
        }

        override suspend fun apply(row: IrisMetadataRow) {
            if (staleAccount) throw NativeApiError(409, "A conta mudou.", code = "drive_account_changed")
            saved += row
        }
    }

    @Test fun reviewsBothProvidersAndAppliesOnlyTheConfirmedFolderAndFile() = runBlocking {
        val gateway = Provider()
        val review = IrisMetadataReview(listOf(pixiv, danbooru), gateway)
        review.examine({}) { _, _ -> }
        assertEquals(listOf("Moon 123456_p2.png", "Cloud [654321].png"), review.rows.map { it.name })
        assertEquals(listOf("www.pixiv.net", "danbooru.donmai.us"), review.rows.map { java.net.URI(it.source).host })
        assertTrue(gateway.saved.isEmpty())
        review.apply(setOf(danbooru.file.id)) { _, _ -> }
        assertEquals(listOf(danbooru), gateway.saved.map { it.target })
        assertEquals("file-booru-fixture", gateway.saved.single().token)
        assertEquals(IrisMetadataStatus.UPDATED, review.rows.last().status)
        assertEquals(IrisMetadataStatus.READY, review.rows.first().status)
    }

    @Test fun resumesAtThePausedDanbooruTargetAndRetainsThePixivPage() = runBlocking {
        val gateway = Provider().apply { paused = true }
        val review = IrisMetadataReview(listOf(pixiv, danbooru), gateway)
        assertTrue(review.examine({}) { _, _ -> }!!.contains("1 de 2"))
        assertFalse(review.complete)
        assertEquals("Moon 123456_p2.png", review.rows.single().name)
        gateway.paused = false
        review.examine({}) { _, _ -> }
        assertEquals(listOf(pixiv, danbooru, danbooru), gateway.inspected)
        assertTrue(review.complete)
    }

    @Test fun tellsGenericNamesFromDescriptiveOnes() {
        for (name in listOf("illust_67654868_20260402_220415.jpg", "123456_p0.png", "download (2).jpg",
            "__rover_drawn_by_someone__" + "a".repeat(32) + ".png", "b".repeat(32) + ".jpg", "IMG_20260101_1.jpg")) {
            assertTrue(name, isGenericName(name))
        }
        for (name in listOf("Titulo 123456_p0.jpg", "Frieren (Sousou No Frieren) [789].png", "Imagination.png")) {
            assertFalse(name, isGenericName(name))
        }
    }

    @Test fun changedDriveAccountStopsTheApprovedBatch() {
        val gateway = Provider().apply { staleAccount = true }
        val review = IrisMetadataReview(listOf(pixiv, danbooru), gateway)
        runBlocking { review.examine({}) { _, _ -> } }
        assertThrows(NativeApiError::class.java) { runBlocking { review.apply(review.selected.toSet()) { _, _ -> } } }
        assertTrue(gateway.saved.isEmpty())
    }

    @Test
    fun aCollectionNameInsideShaftIsNotASecondLibrary() {
        fun folder(id: String, name: String, parent: String) = DriveItem(id, name, folderType, null, null, parent = parent)
        val main = folder("root", "Illusts", "my-drive") to listOf(folder("shaft", "Shaft", "root"))
        val inner = folder("inner", "illusts", "shaft") to listOf(folder("stray", "Danbooru", "inner"))
        assertEquals(listOf(main), outsideShaft(listOf(main, inner)))
    }
}
