package org.rhea.workspace

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** A Danbooru tag being followed. [after] is the newest post already seen. */
internal data class Followed(val tag: String, val url: String, val after: Long)

internal const val MAX_FOLLOWED = 50

private val followable = Regex(
    "https://(?:danbooru|safebooru)\\.donmai\\.us/(?:(?:artists|users)/[0-9]+/?|(?:posts/?)?\\?(?:[^\\s#]*&)?tags=[^\\s#]+)(?:[&#?].*)?",
    RegexOption.IGNORE_CASE)

/** One profile or tag search per line; anything else is returned as refused. */
internal fun followLinks(text: String): Pair<List<String>, List<String>> {
    val lines = text.lines().map(String::trim).filter(String::isNotEmpty).distinct()
    return lines.partition { followable.matches(it) }
}

/** The list lives on this device, like the web list lives in the browser. */
internal class FollowStore(context: Context) {
    private val preferences = context.getSharedPreferences("iris", Context.MODE_PRIVATE)

    fun all(): List<Followed> = runCatching {
        val array = JSONArray(preferences.getString("following", "[]"))
        (0 until array.length()).mapNotNull(array::optJSONObject).map {
            Followed(it.getString("tag"), it.getString("url"), it.getLong("after"))
        }
    }.getOrDefault(emptyList())

    private fun write(rows: List<Followed>) {
        val array = JSONArray()
        rows.forEach { array.put(JSONObject().put("tag", it.tag).put("url", it.url).put("after", it.after)) }
        preferences.edit().putString("following", array.toString()).apply()
    }

    /** False when the tag is already followed or the list is full. */
    fun add(row: Followed): Boolean {
        val rows = all()
        if (rows.size >= MAX_FOLLOWED || rows.any { it.url == row.url }) return false
        write(rows + row)
        return true
    }

    fun remove(url: String) = write(all().filterNot { it.url == url })

    fun seen(latest: Map<String, Long>) =
        write(all().map { it.copy(after = maxOf(it.after, latest[it.url] ?: 0)) })
}
