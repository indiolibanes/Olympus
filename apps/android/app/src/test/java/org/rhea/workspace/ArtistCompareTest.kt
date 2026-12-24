package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArtistCompareTest {
    @Test fun readsAPixivArtistFromALinkAnIdOrAFolderName() {
        for (input in listOf("https://www.pixiv.net/users/123", "https://www.pixiv.net/en/users/123/artworks",
            "123", "Some Artist (123)")) {
            val query = artistQuery(input)!!
            assertEquals(ArtistPlatform.PIXIV, query.platform)
            assertEquals("123", query.key)
        }
    }

    @Test fun readsADanbooruArtistAndRejectsOtherAddresses() {
        assertEquals("https://danbooru.donmai.us/posts?tags=some_artist", artistQuery("Some Artist")!!.address)
        assertEquals(ArtistPlatform.DANBOORU, artistQuery("https://danbooru.donmai.us/artists/9")!!.platform)
        assertNull(artistQuery("https://example.com/users/1"))
        assertNull(artistQuery("user:someone"))
        assertNull(artistQuery(""))
    }

    @Test fun offersOnlyMissingWorksAndSeparatesTheNewerOnes() {
        val gap = pixivGap(listOf("500", "400", "300", "200", "100"),
            drive = listOf("Title 300 p0.jpg", "illust_100_20240101_101010.png"), phone = listOf("400_p1.jpg", "IMG_200.jpg"))
        assertEquals(listOf("500", "200"), gap.missing)
        assertEquals(listOf("500"), gap.newer)
        assertEquals(2, gap.onDrive)
        assertEquals(1, gap.onPhone)
    }

    @Test fun treatsEverythingAsNewWhenNothingIsKept() {
        val gap = pixivGap(listOf("20", "10"), emptyList(), emptyList())
        assertEquals(gap.missing, gap.newer)
    }

    @Test fun recognisesDanbooruFilesByNumberOrChecksum() {
        val sum = "0123456789abcdef0123456789abcdef"
        val owned = BooruOwned(listOf("Someone danbooru-42.jpg", "__a_drawn_by_b__$sum.png"), listOf("f".repeat(32)))
        assertTrue(owned.has(42, ""))
        assertTrue(owned.has(7, sum.uppercase()))
        assertTrue(owned.has(8, "f".repeat(32)))
        assertFalse(owned.has(43, "e".repeat(32)))
    }
}
