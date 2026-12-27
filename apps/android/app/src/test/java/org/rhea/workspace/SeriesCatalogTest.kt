package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SeriesCatalogTest {
    private fun entry(id: Long, title: String, work: String, season: Int? = null, edition: String? = null,
        year: Int? = null, malId: Long? = id, studios: List<String> = emptyList()) =
        Series(2, id, title, "https://t.me/c/1/$id", SeriesCatalog.compact(work), work, malId = malId,
            season = season, edition = edition, year = year, studios = studios, files = 1)

    private val series = listOf(
        entry(1, "Aurora Academy", "Aurora Academy", year = 2016),
        entry(2, "Aurora Academy 2nd Season", "Aurora Academy", season = 2, year = 2020),
        entry(3, "Aurora Academy OVA", "Aurora Academy", edition = "OVA"),
        entry(4, "K-On!!", "K-On!!", studios = listOf("Example Studio")),
        entry(5, "Night Parade", "Night Parade"),
    )
    private val none: (String) -> MalInfo? = { null }
    private fun search(query: String, info: (String) -> MalInfo? = none) =
        SeriesCatalog.search(SeriesCatalog.works(series, info), query, info)

    @Test fun seasonsOfOneTitleAreOneWorkAndAreLabelled() {
        val works = SeriesCatalog.works(series, none)
        assertEquals(listOf("Aurora Academy", "K-On!!", "Night Parade"), works.map { it.title })
        val aurora = works.first().entries
        assertEquals(listOf("1ª temporada", "2ª temporada", "OVA"), aurora.map { SeriesCatalog.label(it, aurora) })
    }

    @Test fun myAnimeListRelationsJoinDifferentTitles() {
        val info: (String) -> MalInfo? = { key -> if (key == "5") MalInfo(5, null, relations = listOf(4)) else null }
        assertEquals(2, SeriesCatalog.works(series, info).size)
    }

    @Test fun searchUnderstandsSeasonsSpellingAndOtherNames() {
        assertEquals(setOf(2L), search("aurora 2 temporada").single().hits)
        assertEquals(setOf(2L), search("Aurora 2ª temporada").single().hits)
        assertEquals(setOf(1L), search("aurora s1").single().hits)
        assertEquals(setOf(3L), search("aurora ova").single().hits)
        assertEquals(setOf(2L), search("aurora 2020").single().hits)
        assertEquals("K-On!!", search("kon").first().work.title)
        assertEquals("Night Parade", search("nigth parade").first().work.title)
        assertEquals("K-On!!", search("example studio").single().work.title)
        assertTrue(search("borealis").isEmpty())
        val info: (String) -> MalInfo? = { key -> if (key == "5") MalInfo(5, null, titles = listOf("Desfile Noturno")) else null }
        assertEquals("Night Parade", search("desfile", info).single().work.title)
        assertEquals(3, search("").size)
    }

    @Test fun pendingWorkAndLetterNamesAreReadable() {
        assertEquals(listOf("sem capa"), SeriesCatalog.issues(series[0].copy(cover = false, malId = null)))
        assertEquals(listOf("sem ficha do MAL", "arquivos fora de ordem no Telegram", "capa repetida"),
            SeriesCatalog.issues(series[0].copy(malId = null, unordered = true, duplicates = listOf(9))))
        assertEquals("A", SeriesCatalog.letter("Letter A [NEW]"))
        assertEquals("0–9", SeriesCatalog.letter("Numbers 0-9 [NEW]"))
        assertEquals("B", SeriesCatalog.letter("Letter \u03b2 [NEW]"))
    }

    // The same cases as the web's rhea-series-catalog test, so both screens write them alike.
    @Test fun sizesAndTopicLinksAreWrittenAsOnTheWeb() {
        assertEquals(listOf("512 B", "4,0 KB", "1,5 MB", "700 MB"),
            listOf(512L, 4096L, 1572864L, 734003200L).map(SeriesCatalog::formatSize))
        assertEquals("https://t.me/c/1/2", SeriesCatalog.topicLink(entry(9, "Aurora", "Aurora")))
    }

    @Test fun aTitleWithAYearFindsTheEntryOfThatYear() {
        assertEquals("Aurora" to 2008, SeriesCatalog.searchTitle("Aurora (2008)"))
        assertEquals("Aurora 2008" to null, SeriesCatalog.searchTitle("Aurora 2008"))
        val answers = listOf(Candidate(1, listOf("Aurora"), 2024), Candidate(2, listOf("Aurora!"), 2008),
            Candidate(3, listOf("Aurora Two"), 2008))
        assertEquals(2L, SeriesCatalog.exact("Aurora (2008)", answers)?.id)
        assertEquals(1L, SeriesCatalog.exact("Aurora", answers)?.id)
        assertEquals(null, SeriesCatalog.exact("Borealis", answers))
    }

    @Test fun aLetterKeepsOnlyItsWorks() {
        val works = SeriesCatalog.works(series, none)
        val all = SeriesCatalog.search(works, "", none)
        assertEquals(3, SeriesCatalog.inLetter(all, mapOf(2L to "A"), null).size)
        assertEquals(3, SeriesCatalog.inLetter(all, mapOf(2L to "A"), "A").size)
        assertTrue(SeriesCatalog.inLetter(all, mapOf(2L to "A"), "B").isEmpty())
    }

    // The same cases as the web's rhea-series-catalog test.
    @Test fun anotherNameFindsAnEntryOnlyWhenItsTitleDoesNot() {
        val answers = listOf(Candidate(1, listOf("Lantern Keepers", "Deng Long"), null), Candidate(2, listOf("Borealis"), null))
        assertEquals(1L, SeriesCatalog.exact("Deng", answers, listOf("Lantern Keepers"))?.id)
        assertEquals(2L, SeriesCatalog.exact("Borealis", answers, listOf("Lantern Keepers"))?.id)
        assertEquals(3L, SeriesCatalog.exact("Go-toubun no Aurora",
            listOf(Candidate(3, listOf("5-toubun no Aurora"), null)))?.id)
    }

    @Test fun theFilesOfAnEntryAreListedByReleaseGroup() {
        fun file(id: Long, fansub: String) = SeriesFile(id, "file", "https://t.me/c/1/$id", 1, fansub, null, null, null)
        val groups = SeriesCatalog.byFansub(listOf(file(1, "A"), file(2, ""), file(3, "A")))
        assertEquals(listOf("A" to listOf(1L, 3L), "" to listOf(2L)), groups.map { it.first to it.second.map { row -> row.id } })
    }
}
