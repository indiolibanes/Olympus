package org.rhea.workspace

import android.content.Context
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

internal data class PixivPage(val width: Int, val height: Int, val url: String?)
internal data class LocalImage(val name: String, val work: String, val width: Int, val height: Int, val size: Long?)

/** A page is named only when exactly one original matches the local file. */
internal fun identifyPage(width: Int, height: Int, size: Long?, pages: List<PixivPage>,
    remoteSize: (String) -> Long?): Int? {
    if (width <= 0 || height <= 0) return null
    val same = pages.indices.filter { pages[it].width == width && pages[it].height == height }
    if (same.size <= 1) return same.singleOrNull()
    if (size == null) return null
    return same.filter { index -> pages[index].url?.let(remoteSize) == size }.singleOrNull()
}

internal fun contentHash(input: InputStream): String {
    val digest = MessageDigest.getInstance("MD5")
    val buffer = ByteArray(64 * 1024)
    while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        digest.update(buffer, 0, count)
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
}

/**
 * Names of source files whose bytes already exist: in an artist folder, or in an earlier
 * source file. Only equal sizes are hashed. Nothing is deleted.
 */
internal fun <T> redundantCopies(source: List<T>, organized: List<T>, name: (T) -> String,
    size: (T) -> Long?, hash: (T) -> String?): Set<String> {
    val organizedBySize = organized.groupBy(size)
    val result = mutableSetOf<String>()
    for ((bytes, group) in source.groupBy(size)) {
        if (bytes == null || bytes <= 0) continue
        val others = organizedBySize[bytes].orEmpty()
        if (group.size + others.size < 2) continue
        val seen = others.mapNotNullTo(mutableSetOf(), hash)
        // Keep an already descriptive name ahead of a manual download name.
        for (item in group.sortedWith(compareBy<T> { manualPixivName(name(it)) != null }.thenBy { name(it) })) {
            val value = hash(item) ?: continue
            if (!seen.add(value)) result.add(name(item))
        }
    }
    return result
}

/** Looks up pages at one request per second and remembers each identified file. */
internal suspend fun resolveShaftPages(context: Context, images: List<LocalImage>, shouldPause: () -> Boolean,
    onProgress: suspend (done: Int, total: Int) -> Unit): Map<String, Int> {
    val known = context.getSharedPreferences("shaft-pages", Context.MODE_PRIVATE)
    fun key(image: LocalImage) = "${image.name}|${image.size}"
    val found = mutableMapOf<String, Int>()
    for (image in images) if (known.contains(key(image))) found[image.name] = known.getInt(key(image), 0)
    val prefs = context.getSharedPreferences("shaft", Context.MODE_PRIVATE)
    if (prefs.getLong("retryAfter", 0) > System.currentTimeMillis()) return found
    val works = images.filterNot { it.name in found }.groupBy(LocalImage::work)
    var done = 0
    try {
        for ((work, files) in works) {
            currentCoroutineContext().ensureActive()
            if (shouldPause()) break
            delay(1000)
            val pages = requestPages(work)
            val sizes = mutableMapOf<String, Long?>()
            for (image in files) {
                val page = identifyPage(image.width, image.height, image.size, pages) { url ->
                    sizes.getOrPut(url) { originalSize(url, work) }
                } ?: continue
                found[image.name] = page
                known.edit().putInt(key(image), page).apply()
            }
            onProgress(++done, works.size)
        }
    } catch (_: IOException) {
        // Keep what was identified; the next scan resumes.
    } catch (_: org.json.JSONException) {
    }
    return found
}

private fun pixivConnection(url: String, work: String): HttpURLConnection =
    (URL(url).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        useCaches = false
        connectTimeout = 15_000
        readTimeout = 15_000
        setRequestProperty("Referer", "https://www.pixiv.net/artworks/$work")
        setRequestProperty("User-Agent", "RHEA-Shaft-Migration/1.0")
    }

private fun requestPages(work: String): List<PixivPage> {
    val connection = pixivConnection("https://www.pixiv.net/ajax/illust/$work/pages", work)
    return try {
        when (val status = connection.responseCode) {
            200 -> {
                val data = ByteArrayOutputStream()
                connection.inputStream.use { input ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (data.size() + count > 2 * 1024 * 1024) throw IOException("Resposta grande demais.")
                        data.write(buffer, 0, count)
                    }
                }
                val body = JSONObject(data.toString("UTF-8")).optJSONArray("body") ?: return emptyList()
                (0 until body.length()).map { index ->
                    val page = body.getJSONObject(index)
                    PixivPage(page.optInt("width"), page.optInt("height"),
                        page.optJSONObject("urls")?.opt("original") as? String)
                }
            }
            403, 404, 410 -> emptyList()
            else -> throw IOException("O Pixiv pausou a consulta (HTTP $status).")
        }
    } finally {
        connection.disconnect()
    }
}

private fun originalSize(url: String, work: String): Long? {
    // Only Pixiv's own image host receives a request.
    if (!url.startsWith("https://i.pximg.net/")) return null
    val connection = pixivConnection(url, work)
    return try {
        connection.requestMethod = "HEAD"
        connection.setRequestProperty("Accept-Encoding", "identity")
        if (connection.responseCode == 200) connection.contentLengthLong.takeIf { it > 0 } else null
    } finally {
        connection.disconnect()
    }
}
