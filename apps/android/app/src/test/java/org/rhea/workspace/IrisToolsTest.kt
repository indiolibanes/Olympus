package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IrisToolsTest {
    @Test fun listsShaftArtistsOnceFromDriveAndPhone() {
        val artists = knownArtists(
            drive = listOf("Beta (20)" to null, "Renamed folder" to "30", "Loose folder" to null),
            phone = listOf("alpha (10)", "Beta (20)", "DCIM"))
        assertEquals(listOf("10", "20", "30"), artists.map { it.id })
        assertFalse(artists[0].onDrive)
        assertTrue(artists[1].onDrive && artists[1].onPhone)
        assertEquals("Renamed folder", artists[2].name)
    }

    @Test fun laysOutTheZipByArtistAndKeepsEqualNames() {
        val paths = ArchivePaths()
        val artist = listOf("Someone" to "7")
        assertEquals("Someone (7)/a.png", paths.path("a.png", "pixiv", artist, false, false, false))
        assertEquals("Someone (7)/2/a.png", paths.path("a.png", "pixiv", artist, false, false, false))
        assertEquals("Para revisar/R18/AI/Artista não identificado/b.png",
            paths.path("b.png", "danbooru", emptyList(), true, true, true))
    }

    @Test fun acceptsOnlyDanbooruProfilesAndTagSearchesToFollow() {
        val (links, refused) = followLinks("https://danbooru.donmai.us/posts?tags=some_artist\n\n" +
            "https://danbooru.donmai.us/artists/9\nhttps://example.com/posts?tags=x\nhttps://danbooru.donmai.us/posts/5")
        assertEquals(2, links.size)
        assertEquals(2, refused.size)
    }

    @Test fun readsAWallpaperRequest() {
        assertEquals(WallRequest("genshin_impact", 12, 8),
            parseWallRequest("12 do Genshin para o celular e outras 8 para o tablet"))
        assertEquals(WallRequest("wuthering_waves", 15, 15), parseWallRequest("minhas favoritas"))
    }

    @Test fun picksOneRecognisedCharacterAndPrefersFavorites() {
        val characters = listOf(WallCharacter("first_girl_(game)", "First Girl", false, 3))
        val post = WallPost("g", "solo 1girl first_girl_(game)", "solo 1girl", "first_girl_(game)")
        assertEquals("first_girl_(game)", soloCharacter(post))
        assertNull(soloCharacter(post.copy(general = "solo 1girl", tags = "solo 1girl comic")))
        val files = listOf(
            WallFile("big", "First Girl big.png", "x", 2000, 4000, true),
            WallFile("liked", "art danbooru-5.png", "x", 1000, 2000, true),
            WallFile("wide", "First Girl wide.png", "x", 100, 100, true))
        val found = wallCandidates(files, characters, mapOf("5" to post), emptyMap(), setOf("5"))
        val phone = found.groups.getValue(WallDevice.PHONE).getValue("First Girl")
        assertEquals(listOf("liked", "big"), phone.map { it.file.id })
        assertEquals(WallRating.GENERAL, phone[0].rating)
        assertTrue(found.groups.getValue(WallDevice.TABLET).isEmpty())
    }
}
