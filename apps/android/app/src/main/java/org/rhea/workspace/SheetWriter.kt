package org.rhea.workspace

import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/** A cover that is going to receive the MyAnimeList sheet of [malId]. */
internal class PendingSheet(val item: Series, val malId: Long, val malTitle: String, val year: Int?)

/** Waits out a short pause asked by Telegram or MyAnimeList instead of giving up. */
internal suspend fun <T> patiently(call: suspend () -> T): T {
    var waits = 0
    while (true) {
        try {
            return call()
        } catch (error: NativeApiError) {
            if (error.status != 429 || ++waits > 3 || error.retryAfter > 120) throw error
            delay(error.retryAfter.coerceAtLeast(3) * 1000L)
        }
    }
}

/**
 * Adds the technical sheet below the name of each cover in Telegram. Nothing is replaced or removed, and a cover
 * that already has a sheet, or changed since it was read, is left as it is.
 */
internal object SheetWriter {
    private const val BATCH = 5

    /** Returns how many covers now carry a sheet. */
    suspend fun write(api: TelegramCloud, access: NativeAccess, topic: Long, pending: List<PendingSheet>,
        progress: (Int) -> Unit): Int {
        var written = 0
        var channel = ""
        val posts = mutableListOf<JSONObject>()
        suspend fun send() {
            if (posts.isEmpty()) return
            val body = JSONObject().put("channelId", channel).put("topicId", topic).put("confirm", true)
                .put("posts", JSONArray(posts.toList()))
            val answer = patiently { access.request("/api/rhea/telegram-mtproto?op=catalogcaptions", body) }
            // Some refusals arrive as an ordinary answer, naming the state of the reader.
            if (answer.optString("state") != "catalog_captions") {
                throw NativeApiError(409, "O leitor do Telegram não aceitou a gravação.", answer.optString("state"))
            }
            written += answer.objects("results").count { it.optString("outcome") in listOf("updated", "current") }
            posts.clear()
        }
        pending.forEachIndexed { index, sheet ->
            progress(index)
            val target = patiently { api.seriesFiles(topic, sheet.item.id, 0) }.optJSONObject("target")
                ?: return@forEachIndexed
            val caption = target.getString("caption")
            channel = target.getString("channelId")
            val request = JSONObject().put("malId", sheet.malId).put("caption", caption)
            sheet.item.fansubs.takeIf { it.isNotEmpty() }?.let { request.put("fansub", it.joinToString(" · ").take(120)) }
            val details = patiently { access.request("/api/rhea/anime-metadata", request) }.optString("sheet")
            if (details.isEmpty()) return@forEachIndexed
            posts.add(JSONObject().put("id", sheet.item.id).put("kind", "cover").put("details", details)
                .put("caption", caption))
            if (posts.size == BATCH) send()
        }
        send()
        return written
    }
}
