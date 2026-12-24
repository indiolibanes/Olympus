package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ShaftPagesTest {
    private val pages = listOf(PixivPage(100, 200, "a"), PixivPage(300, 400, "b"), PixivPage(300, 400, "c"))
    private val sizes = mapOf("a" to 10L, "b" to 20L, "c" to 30L)

    @Test
    fun identifiesAPageByDimensionsThenByExactSize() {
        assertEquals(0, identifyPage(100, 200, null, pages, sizes::get))
        assertEquals(2, identifyPage(300, 400, 30, pages, sizes::get))
        assertNull(identifyPage(300, 400, 99, pages, sizes::get))
        assertNull(identifyPage(500, 500, 10, pages, sizes::get))
    }

    @Test
    fun marksOnlyIdenticalContentAsARedundantCopy() {
        data class File(val name: String, val size: Long, val hash: String)
        val source = listOf(File("illust_90000001_20260101_120000.jpg", 5, "x"),
            File("illust_90000001_20260102_120000.jpg", 5, "x"), File("other.jpg", 5, "y"),
            File("illust_90000002_20260101_120000.jpg", 7, "z"))
        val organized = listOf(File("Obra 90000002 p0.jpg", 7, "z"))
        assertEquals(setOf("illust_90000001_20260102_120000.jpg", "illust_90000002_20260101_120000.jpg"),
            redundantCopies(source, organized, File::name, File::size, File::hash))
    }

    @Test
    fun listsEveryIdenticalSetWithTheCopyWorthKeepingFirst() {
        data class File(val name: String, val size: Long, val hash: String)
        val source = listOf(File("illust_90000001_20260101_120000.jpg", 5, "x"), File("Obra 90000001 p0.jpg", 5, "x"),
            File("lone.jpg", 9, "q"), File("other.jpg", 5, "y"))
        val organized = listOf(File("A p0.jpg", 7, "z"), File("B p0.jpg", 7, "z"))
        val groups = identicalGroups(source, organized, File::name, File::size, File::hash)
            .map { group -> group.map { it.item.name to it.organized } }
            .sortedBy { it.first().first }
        assertEquals(listOf(
            listOf("A p0.jpg" to true, "B p0.jpg" to true),
            listOf("Obra 90000001 p0.jpg" to false, "illust_90000001_20260101_120000.jpg" to false),
        ), groups)
    }

    @Test
    fun movesAnUnidentifiedPageUnderItsOriginalName() {
        val names = listOf("illust_90000001_20260101_120000.jpg", "illust_90000001_20260101_120001.jpg")
        val plan = planShaftFiles(names, ShaftIndex(emptyMap(), emptyMap(), emptyMap()),
            mapOf("90000001" to PixivArtist("42", "Author", "Obra", 3)), emptySet(), normalizeManual = true,
            pages = mapOf(names[0] to 2), keepUncertainName = true)
        assertEquals("Obra 90000001 p2.jpg", plan[0].targetName)
        assertEquals(names[1], plan[1].targetName)
        assertEquals(listOf(false, true), plan.map(ShaftEntry::pageUnknown))
        assertEquals(listOf(ShaftDisposition.READY, ShaftDisposition.READY), plan.map(ShaftEntry::disposition))
    }
}
