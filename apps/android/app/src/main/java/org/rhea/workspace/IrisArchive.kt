package org.rhea.workspace

import java.util.Locale

/** The same folder layout as the web Íris ZIP: review and content marks first, then the artist. */
internal class ArchivePaths {
    private val folders = mutableMapOf<String, String>()
    private val names = mutableSetOf<String>()
    private val used = mutableSetOf<String>()

    fun path(file: String, platform: String, artists: List<Pair<String, String>>, sourceDeleted: Boolean,
        adult: Boolean, ai: Boolean): String {
        val category = listOfNotNull("Para revisar".takeIf { sourceDeleted }, "R18".takeIf { adult }, "AI".takeIf { ai })
        val folder = folderFor(platform, artists.sortedBy { it.first.lowercase(Locale.ROOT) })
        return unique((category + folder).joinToString("/") + "/", cleanDocumentName(file.replace('/', '_')))
    }

    private fun folderFor(platform: String, artists: List<Pair<String, String>>): String {
        if (artists.isEmpty()) return "Artista não identificado"
        val key = artists.joinToString("|") { it.second.ifEmpty { it.first } }
        folders[key]?.let { return it }
        val label = artists.joinToString(" & ") { (name, id) ->
            val clean = cleanDocumentName(name.replace(Regex("[<>:\"/\\\\|?*]"), "_").trim(' ', '.')).take(70)
            if (id.isEmpty()) clean else "$clean ($id)"
        }.take(100)
        var folder = label
        var index = 2
        while (folder.lowercase(Locale.ROOT) in names) folder = "$label (${index++})"
        names += folder.lowercase(Locale.ROOT)
        folders[key] = folder
        return folder
    }

    /** Equal names keep their spelling and go into a numbered subfolder. */
    private fun unique(folder: String, name: String): String {
        var path = folder + name
        var index = 2
        while (!used.add(path.lowercase(Locale.ROOT))) path = "$folder${index++}/$name"
        return path
    }
}
