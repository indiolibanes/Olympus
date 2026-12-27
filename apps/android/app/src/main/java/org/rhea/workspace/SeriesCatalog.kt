package org.rhea.workspace

import java.text.Normalizer
import java.util.Locale

/** One entry of a work in the organized library: a season, a film, an OVA. Each has its own cover in its letter. */
internal data class Series(
    val topic: Long, val id: Long, val title: String, val link: String, val work: String, val workTitle: String,
    val malId: Long? = null, val format: String? = null, val year: Int? = null, val episodes: Int? = null,
    val score: Double? = null, val status: String? = null, val season: Int? = null, val part: Int? = null,
    val edition: String? = null, val studios: List<String> = emptyList(), val genres: List<String> = emptyList(),
    val aliases: List<String> = emptyList(), val fansubs: List<String> = emptyList(), val files: Int = 0,
    val size: Long = 0, val cover: Boolean = true, val unordered: Boolean = false, val sheetTitle: String? = null,
    /** Messages that publish this cover a second time, with no file of their own. */
    val duplicates: List<Long> = emptyList(),
) {
    /** What the MyAnimeList record of this entry is stored under. */
    val infoKey: String get() = malId?.toString() ?: ("t:" + SeriesCatalog.compact(title))
}

/** What MyAnimeList adds to an entry: its cover image, its other names and how it relates to other entries. */
internal data class MalInfo(
    val id: Long, val cover: String?, val titles: List<String> = emptyList(), val synopsis: String = "",
    val relations: List<Long> = emptyList(),
)

internal data class Work(val key: String, val title: String, val entries: List<Series>)
internal data class Match(val work: Work, val hits: Set<Long> = emptySet())

/** A MyAnimeList answer to a title, as far as choosing one of them needs. */
internal data class Candidate(val id: Long, val titles: List<String>, val year: Int? = null)

internal object SeriesCatalog {
    private val marks = Regex("\\p{Mn}+")
    private val separators = Regex("[^\\p{L}\\p{N}]+")

    fun normalize(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFKD).replace(marks, "")
        .lowercase(Locale.ROOT).replace(separators, " ").trim()

    fun compact(text: String): String = normalize(text).replace(" ", "")

    private val numeral = Regex("^gotoubun")

    /** One spelling for the ways release names romanize the same title, as on the web. */
    fun fold(text: String): String = compact(text).replace(numeral, "5toubun").replace("comedy", "come")
        .replace("ou", "o").replace("uu", "u")

    /** The files of one entry by release group, in the order they arrive. */
    fun byFansub(files: List<SeriesFile>): List<Pair<String, List<SeriesFile>>> =
        files.groupBy { it.fansub }.toList()

    private val entryOrder = compareBy<Series>({ it.edition != null }, { it.season ?: 1 }, { it.year ?: 9999 },
        { it.part ?: 0 }, { it.title.lowercase(Locale.ROOT) }, { it.id })

    /** Entries of the same title, or that MyAnimeList relates to each other, are one work. */
    fun works(series: List<Series>, info: (String) -> MalInfo?): List<Work> {
        val parent = IntArray(series.size) { it }
        fun root(index: Int): Int {
            var at = index
            while (parent[at] != at) {
                parent[at] = parent[parent[at]]
                at = parent[at]
            }
            return at
        }
        fun join(a: Int, b: Int) {
            parent[root(a)] = root(b)
        }
        val byWork = HashMap<String, Int>()
        val byMal = HashMap<Long, Int>()
        series.forEachIndexed { index, item ->
            byWork.put(item.work, index)?.let { join(it, index) }
            item.malId?.let { id -> byMal.put(id, index)?.let { join(it, index) } }
        }
        series.forEachIndexed { index, item ->
            info(item.infoKey)?.relations?.forEach { id -> byMal[id]?.let { join(it, index) } }
        }
        return series.indices.groupBy(::root).values.map { members ->
            val entries = members.map(series::get).sortedWith(entryOrder)
            val first = entries.first()
            Work(compact(first.workTitle) + "/" + first.topic + "/" + first.id, first.workTitle, entries)
        }.sortedBy { normalize(it.title) }
    }

    private val editions = mapOf("OVA" to "OVA", "ONA" to "ONA", "SPECIAL" to "Especial", "MOVIE" to "Filme")

    fun label(item: Series, siblings: List<Series>): String {
        val name = editions[item.edition] ?: when {
            item.season != null -> "${item.season}ª temporada"
            siblings.any { (it.season ?: 0) > 1 } && siblings.count { it.season == null && it.edition == null } == 1 ->
                "1ª temporada"
            else -> "Série"
        }
        return if (item.part != null) "$name · parte ${item.part}" else name
    }

    fun issues(item: Series): List<String> = listOfNotNull(
        "sem capa".takeIf { !item.cover },
        "sem ficha do MAL".takeIf { item.cover && item.malId == null },
        "capa sem arquivos".takeIf { item.files == 0 },
        "arquivos fora de ordem no Telegram".takeIf { item.unordered },
        "capa repetida".takeIf { item.duplicates.isNotEmpty() },
    )

    private class Query(val season: Int?, val edition: String?, val year: Int?, val words: List<String>, val whole: String)

    private val seasonForms = listOf(
        Regex("\\b(\\d{1,2}) ?(?:a |o )?(?:temporada|temp)\\b"),
        Regex("\\b(?:temporada|temp|season) ?(\\d{1,2})\\b"),
        Regex("\\b(\\d{1,2})(?:st|nd|rd|th) season\\b"),
        Regex("\\bs(\\d{1,2})\\b"),
    )
    private val editionWords = mapOf("ova" to "OVA", "ovas" to "OVA", "ona" to "ONA", "filme" to "MOVIE",
        "filmes" to "MOVIE", "movie" to "MOVIE", "especial" to "SPECIAL", "especiais" to "SPECIAL", "special" to "SPECIAL")

    private fun parse(text: String): Query {
        var rest = normalize(text)
        var season: Int? = null
        for (form in seasonForms) {
            val found = form.find(rest) ?: continue
            season = found.groupValues[1].toInt()
            rest = rest.removeRange(found.range).trim()
            break
        }
        var edition: String? = null
        var year: Int? = null
        val words = rest.split(' ').filter { word ->
            when {
                word.isEmpty() -> false
                editionWords.containsKey(word) -> { edition = editionWords[word]; false }
                word.length == 4 && (word.startsWith("19") || word.startsWith("20")) && word.all(Char::isDigit) -> {
                    year = word.toInt()
                    false
                }
                else -> true
            }
        }
        return Query(season, edition, year, words, words.joinToString(""))
    }

    /** True when the words differ by at most [limit] letters added, removed, changed or swapped with a neighbor. */
    private fun close(a: String, b: String, limit: Int): Boolean {
        if (kotlin.math.abs(a.length - b.length) > limit) return false
        var before = IntArray(b.length + 1)
        var row = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val next = IntArray(b.length + 1)
            next[0] = i
            for (j in 1..b.length) {
                next[j] = minOf(next[j - 1] + 1, row[j] + 1, row[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) next[j] = minOf(next[j], before[j - 2] + 1)
            }
            before = row
            row = next
        }
        return row[b.length] <= limit
    }

    private fun found(word: String, haystack: List<String>): Boolean {
        // Short words and numbers match only from the start of a word: "on" is not inside "Bond".
        if (haystack.any { it.startsWith(word) }) return true
        if (word.length < 3 || word.all(Char::isDigit)) return false
        if (haystack.any { it.contains(word) }) return true
        val limit = if (word.length >= 9) 2 else if (word.length >= 5) 1 else return false
        return haystack.any { close(word, it, limit) || (it.length > word.length && close(word, it.take(word.length), limit)) }
    }

    /** How well one entry answers the query: null when it does not. */
    private fun score(item: Series, work: Work, query: Query, info: MalInfo?): Int? {
        if (query.season != null) {
            val season = item.season ?: if (item.edition == null) 1 else return null
            if (season != query.season) return null
        }
        if (query.edition != null && item.edition != query.edition) return null
        if (query.year != null && item.year != query.year) return null
        if (query.words.isEmpty()) return 1
        val titles = (listOfNotNull(item.title, item.sheetTitle, work.title) + item.aliases + info?.titles.orEmpty())
            .map(::normalize).distinct()
        val names = titles.map { it.replace(" ", "") }
        when {
            names.any { it == query.whole } -> return 100
            names.any { it.startsWith(query.whole) } -> return 80
            query.whole.length >= 3 && names.any { it.contains(query.whole) } -> return 60
        }
        val words = titles.flatMap { it.split(' ') }
        if (query.words.all { found(it, words) }) return 40
        val facts = (item.studios + item.genres + item.fansubs + listOfNotNull(item.year?.toString()))
            .flatMap { normalize(it).split(' ') }
        return if (query.words.all { found(it, words) || found(it, facts) }) 20 else null
    }

    fun search(works: List<Work>, text: String, info: (String) -> MalInfo?): List<Match> {
        val query = parse(text)
        if (query.words.isEmpty() && query.season == null && query.edition == null && query.year == null) {
            return works.map { Match(it) }
        }
        return works.mapNotNull { work ->
            val scores = work.entries.mapNotNull { item ->
                score(item, work, query, info(item.infoKey))?.let { item.id to it }
            }
            if (scores.isEmpty()) null
            else scores.maxOf { it.second } to Match(work, scores.map { it.first }.toSet())
        }.sortedByDescending { it.first }.map { it.second }
    }

    private val yearNote = Regex("\\s*\\(((?:19|20)\\d{2})\\)\\s*$")

    /** The title to ask MyAnimeList for, and the year a release name added to it: "Aurora (2008)". */
    fun searchTitle(title: String): Pair<String, Int?> {
        val year = yearNote.find(title) ?: return title to null
        return title.removeRange(year.range).trim() to year.groupValues[1].toInt()
    }

    /** The answer whose name is the title; the year decides between two of the same name. Null when none is. */
    fun exact(title: String, candidates: List<Candidate>, aliases: List<String> = emptyList()): Candidate? {
        val (name, year) = searchTitle(title)
        // The entry's own title decides first; another name of it only when no answer has the title.
        for (names in listOf(listOf(name, title), aliases)) {
            val wanted = names.map(::fold).filter { it.isNotEmpty() }.toSet()
            val named = candidates.filter { candidate -> candidate.titles.any { fold(it) in wanted } }
            if (named.isNotEmpty()) return named.firstOrNull { year != null && it.year == year } ?: named.first()
        }
        return null
    }

    /** The matches with an entry in the chosen letter; every match when no letter is chosen. */
    fun inLetter(matches: List<Match>, letters: Map<Long, String>, letter: String?): List<Match> =
        if (letter == null) matches
        else matches.filter { match -> match.work.entries.any { letters[it.topic] == letter } }

    fun letter(topic: String): String {
        val name = topic.replace(Regex("\\s*\\[\\s*new\\s*]\\s*$", RegexOption.IGNORE_CASE), "").trim()
        if (name.startsWith("Numbers", ignoreCase = true)) return "0–9"
        val letter = Regex("^(?:letter|letra)\\s+(\\S)$", RegexOption.IGNORE_CASE).find(name)?.groupValues?.get(1)
            ?.uppercase(Locale.ROOT) ?: name
        // The B shelf is named with a beta.
        return if (letter == "\u0392") "B" else letter
    }

    /** The Telegram link of the topic an entry is in: the same group as the entry, at the topic. */
    fun topicLink(item: Series): String = item.link.substringBeforeLast('/') + "/" + item.topic

    /** A file size written as the web writes it: binary units, one decimal below 100. */
    fun formatSize(bytes: Long): String {
        val units = listOf("B", "KB", "MB", "GB")
        var value = bytes.toDouble()
        var unit = 0
        while (value >= 1024 && unit < units.lastIndex) {
            value /= 1024
            unit++
        }
        val number = if (unit == 0 || value >= 100) Math.round(value).toString()
            else String.format(Locale.ROOT, "%.1f", value)
        return number.replace('.', ',') + " " + units[unit]
    }
}
