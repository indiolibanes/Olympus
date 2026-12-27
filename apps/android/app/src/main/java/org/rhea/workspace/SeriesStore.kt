package org.rhea.workspace

import android.content.Context
import android.net.Uri
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** One letter of the library as last read from the workspace. */
internal class Letter(val topic: Long, val title: String, val series: List<Series>, val partial: Boolean)

/** A file of one series, with the link that opens it in Telegram. */
internal class SeriesFile(val id: Long, val name: String, val link: String, val size: Long, val fansub: String,
    val episode: Int?, val season: Int?, val part: Int?)

private fun JSONObject.textOrNull(name: String) = if (isNull(name)) null else optString(name).takeIf { it.isNotEmpty() }
private fun JSONObject.intOrNull(name: String) = if (has(name) && !isNull(name)) optInt(name) else null
private fun JSONObject.longOrNull(name: String) = if (has(name) && !isNull(name)) optLong(name) else null
private fun JSONObject.strings(name: String): List<String> {
    val array = optJSONArray(name) ?: return emptyList()
    return (0 until array.length()).map { array.optString(it) }.filter { it.isNotEmpty() }
}

internal fun candidateOf(value: JSONObject) =
    Candidate(value.getLong("id"), value.strings("titles"), value.intOrNull("year"))

internal fun seriesFrom(topic: Long, value: JSONObject) = Series(
    topic = topic, id = value.getLong("id"), title = value.getString("title"), link = value.getString("link"),
    work = value.optString("work").ifEmpty { SeriesCatalog.compact(value.getString("title")) },
    workTitle = value.optString("workTitle").ifEmpty { value.getString("title") },
    malId = value.longOrNull("malId"), format = value.textOrNull("format"), year = value.intOrNull("year"),
    episodes = value.intOrNull("episodes"), score = if (value.has("score")) value.optDouble("score") else null,
    status = value.textOrNull("status"), season = value.intOrNull("season"), part = value.intOrNull("part"),
    edition = value.textOrNull("edition"), studios = value.strings("studios"), genres = value.strings("genres"),
    aliases = value.strings("aliases"), fansubs = value.strings("fansubs"), files = value.optInt("files"),
    size = value.optLong("size"), cover = value.optBoolean("cover"), unordered = value.optBoolean("unordered"),
    sheetTitle = value.textOrNull("sheetTitle"),
    duplicates = value.optJSONArray("duplicates")?.let { list -> List(list.length()) { list.getLong(it) } } ?: emptyList(),
)

internal fun seriesFileFrom(value: JSONObject) = SeriesFile(value.getLong("id"), value.getString("name"),
    value.getString("link"), value.optLong("size"), value.optString("fansub"), value.intOrNull("episode"),
    value.intOrNull("season"), value.intOrNull("part"))

private val coverAddress = Regex("^https://cdn\\.myanimelist\\.net/images/anime/(?:[\\w-]+/)*[\\w.-]+\\.(?:png|jpe?g|webp)$")

/**
 * The library index and the MyAnimeList records on this phone. The index is re-read when it is old; a record and
 * its cover are asked for once.
 */
internal class SeriesStore(context: Context) {
    private val index = File(context.filesDir, "nuvem-series.json")
    // The second file of records: the first also remembered misses of a stricter title search.
    private val records = File(context.filesDir, "nuvem-mal-2.json")
    private val covers = File(context.cacheDir, "mal-covers")
    private val raw = LinkedHashMap<Long, JSONObject>()
    private val lookups = HashMap<String, JSONObject>()
    var savedAt = 0L
        private set
    private var readAt = 0L

    /** True when another screen saved a newer index than the one in memory. */
    val changed: Boolean get() = index.lastModified() > readAt

    suspend fun open() = withContext(Dispatchers.IO) {
        readAt = index.lastModified()
        runCatching {
            val saved = JSONObject(index.readText())
            val letters = saved.getJSONArray("letters")
            synchronized(raw) {
                for (i in 0 until letters.length()) letters.getJSONObject(i).let { raw[it.getLong("folder")] = it }
            }
            savedAt = saved.optLong("savedAt")
        }
        runCatching {
            val saved = JSONObject(records.readText())
            synchronized(lookups) { for (key in saved.keys()) lookups[key] = saved.getJSONObject(key) }
        }
        Unit
    }

    val stale: Boolean get() = System.currentTimeMillis() - savedAt > 10 * 60_000

    fun letters(): List<Letter> = synchronized(raw) {
        raw.values.map { letter ->
            val topic = letter.getLong("folder")
            Letter(topic, letter.optString("topic"), letter.objects("series").map { seriesFrom(topic, it) },
                letter.optString("status") == "partial")
        }.sortedBy { SeriesCatalog.letter(it.title) }
    }

    /** Reads every organized letter again, one at a time; a letter that fails keeps what was known about it. */
    suspend fun refresh(api: TelegramCloud, fresh: Boolean, progress: suspend (done: Int, total: Int) -> Unit) {
        val topics = api.organizedTopics()
        val kept = topics.map { it.id }.toSet()
        synchronized(raw) { raw.keys.retainAll(kept) }
        var missed = 0
        topics.forEachIndexed { position, topic ->
            progress(position, topics.size)
            val letter = try {
                api.series(topic.id, fresh)
            } catch (error: NativeApiError) {
                // One letter that cannot be read does not lose the others; a lost session stops everything.
                if (error.status == 401) throw error
                null
            }
            if (letter == null || letter.optString("status") == "unavailable") missed++
            else synchronized(raw) { raw[topic.id] = letter }
        }
        savedAt = if (missed == 0) System.currentTimeMillis() else 0L
        save()
        if (missed > 0) {
            val count = if (missed == 1) "1 letra não pôde ser lida" else "$missed letras não puderam ser lidas"
            throw IOException("$count agora. Use ↻ Atualizar.")
        }
    }

    /** Reads one letter again from Telegram, after something in it was changed. */
    suspend fun refreshLetter(api: TelegramCloud, topic: Long) {
        val letter = api.series(topic, true)
        if (letter.optString("status") == "unavailable") return
        synchronized(raw) { raw[topic] = letter }
        save()
    }

    private suspend fun save() = withContext(Dispatchers.IO) {
        val letters = synchronized(raw) { JSONArray(raw.values.toList()) }
        index.writeText(JSONObject().put("savedAt", savedAt).put("letters", letters).toString())
        readAt = index.lastModified()
    }

    fun info(key: String): MalInfo? {
        val value = synchronized(lookups) { lookups[key] } ?: return null
        if (!value.has("id")) return null
        val relations = value.optJSONArray("relations")
        return MalInfo(value.getLong("id"), value.textOrNull("cover"), value.strings("titles"), value.optString("synopsis"),
            (0 until (relations?.length() ?: 0)).mapNotNull { relations?.optJSONObject(it) }
                // A shared character or an adaptation does not make two entries the same work.
                .filter { it.optString("type") !in setOf("character", "other", "adaptation") }.map { it.getLong("id") })
    }

    fun knows(key: String) = synchronized(lookups) { lookups.containsKey(key) }

    /** Asks MyAnimeList, through the workspace, about one entry. An entry without a match is remembered as such. */
    suspend fun lookUp(access: NativeAccess, item: Series) {
        val answers = candidates(access, item) ?: return
        // A search by title is accepted only when a name of the entry is the same title.
        val found = if (item.malId != null) answers.firstOrNull()
            else SeriesCatalog.exact(item.title, answers.map(::candidateOf), item.aliases)
                ?.let { chosen -> answers.first { it.getLong("id") == chosen.id } }
        synchronized(lookups) { lookups[item.infoKey] = found ?: JSONObject() }
    }

    /** What MyAnimeList answers about one entry; null when the answer is not a list. */
    suspend fun candidates(access: NativeAccess, item: Series): List<JSONObject>? {
        val request = JSONObject()
        if (item.malId != null) request.put("malId", item.malId)
        else request.put("title", SeriesCatalog.searchTitle(item.title).first.take(120)).put("provider", "mal")
        val answer = access.request("/api/rhea/anime-metadata", request)
        return if (answer.optString("state") == "candidates") answer.objects("candidates") else null
    }

    suspend fun saveInfo() = withContext(Dispatchers.IO) {
        val saved = JSONObject()
        synchronized(lookups) { for ((key, value) in lookups) saved.put(key, value) }
        records.writeText(saved.toString())
    }

    /** A MyAnimeList cover image, from this phone when it was already fetched. */
    suspend fun cover(address: String): ByteArray = withContext(Dispatchers.IO) {
        require(coverAddress.matches(address))
        val name = MessageDigest.getInstance("SHA-256").digest(address.toByteArray()).joinToString("") { "%02x".format(it) }
        val file = File(covers, name)
        if (file.isFile) return@withContext file.readBytes()
        val connection = URL(address).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10_000
            connection.readTimeout = 20_000
            if (connection.responseCode != 200) throw IOException("Capa indisponível.")
            val bytes = connection.inputStream.use { stream ->
                val output = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(16 * 1024)
                while (true) {
                    val count = stream.read(buffer)
                    if (count < 0) break
                    if (output.size() + count > 3 * 1024 * 1024) throw IOException("Capa grande demais.")
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            }
            covers.mkdirs()
            file.writeBytes(bytes)
            bytes
        } finally {
            connection.disconnect()
        }
    }

    /** MyAnimeList refuses bursts, so records are asked for one at a time, those on screen first. */
    suspend fun fill(access: NativeAccess, visible: () -> List<Series>, all: () -> List<Series>, arrived: (Series) -> Unit) {
        var failures = 0
        var since = 0
        while (failures < 4) {
            val item = visible().firstOrNull { !knows(it.infoKey) } ?: all().firstOrNull { !knows(it.infoKey) } ?: break
            try {
                lookUp(access, item)
                // An answer that was not a list of candidates is not asked again in this run.
                if (!knows(item.infoKey)) synchronized(lookups) { lookups[item.infoKey] = JSONObject().put("pending", true) }
                failures = 0
                arrived(item)
                if (++since >= 12) {
                    saveInfo()
                    since = 0
                }
                delay(350)
            } catch (error: NativeApiError) {
                if (error.status == 401) break
                failures++
                delay((error.retryAfter.takeIf { it > 0 } ?: (3 * failures)) * 1000L)
            } catch (_: IOException) {
                failures++
                delay(3_000L * failures)
            }
        }
        synchronized(lookups) { lookups.values.removeAll { it.optBoolean("pending") } }
        saveInfo()
    }
}

internal val telegramApps = listOf("org.telegram.messenger", "org.telegram.messenger.web", "org.thunderdog.challegram")

/** Opens a message of the library in the installed Telegram app, or in the browser. */
internal fun android.app.Activity.openInTelegram(link: String) {
    if (!Regex("^https://t\\.me/c/\\d+/\\d+$").matches(link)) return
    val installed = telegramApps.firstOrNull { packageManager.getLaunchIntentForPackage(it) != null }
    if (installed != null) {
        val opened = runCatching {
            startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(link)).setPackage(installed))
        }.isSuccess
        if (opened) return
    }
    openExternalBrowser(Uri.parse(link))
}
