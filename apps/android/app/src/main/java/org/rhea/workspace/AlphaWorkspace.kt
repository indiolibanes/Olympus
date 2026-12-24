package org.rhea.workspace

import java.net.URI
import java.util.Locale

/** A configured UI origin; all navigation and native API requests stay on this origin. */
internal class AlphaWorkspace private constructor(
    val origin: URI,
    private val webRoot: String,
    val mirror: Boolean,
) {
    val label: String get() = origin.authority + webRoot
    val address: String get() = origin.toASCIIString() + webRoot
    val apiPrefix: String get() = if (mirror) "/api/relay" else "/api/rhea"
    val connectionKey: String get() = origin.toASCIIString() + apiPrefix
    fun url(destination: AlphaDestination): String =
        origin.resolve(webRoot + destination.path).toASCIIString()
    fun apiPath(path: String): String {
        require(path.startsWith("/api/rhea/"))
        return apiPrefix + path.removePrefix("/api/rhea")
    }
    fun header(name: String): String =
        if (mirror && name.startsWith("X-Rhea-")) "X-Relay-" + name.removePrefix("X-Rhea-") else name

    companion object {
        fun fromInput(input: String, mirror: Boolean = false): AlphaWorkspace? = runCatching {
            val text = input.trim()
            require(text.isNotEmpty() && text.length <= 2048 && text.none { it.isWhitespace() || it == '\\' })
            val candidate = URI(if ("://" in text) text else "https://$text")
            require(candidate.scheme.equals("https", ignoreCase = true))
            require(candidate.rawUserInfo == null && candidate.host != null)
            require(candidate.port == -1 || candidate.port in 1..65535)
            require(candidate.rawQuery == null)
            val path = candidate.rawPath.orEmpty().removeSuffix("/")
            val roots = listOf("/olympus", "/rhea")
            require(path.isEmpty() || roots.any { root ->
                path == root || AlphaDestination.entries.any { path == root + it.path.substringBefore('#').removeSuffix("/") }
            })
            val root = if (mirror || path == "/rhea" || path.startsWith("/rhea/")) "/rhea" else "/olympus"
            AlphaWorkspace(URI("https", null, candidate.host.lowercase(Locale.ROOT), candidate.port,
                null, null, null), root, mirror)
        }.getOrNull()
    }
}

internal enum class AlphaDestination(val path: String) {
    HOME("/"),
    DRIVE("/arquivos"),
    FULL_DRIVE("/gdrive"),
    UPLOAD("/#enviar"),
    DRIVE_SETTINGS("/#armazenamento"),
    ASSISTANTS("/#assistente"),
    CATALOG("/image-catalog"),
    IRIS("/iris"),
    IRIS_COLLECTION("/iris/acervo"),
    IRIS_WALLPAPERS("/iris/wallpapers"),
    MEGA("/mega"),
    TELEGRAM("/library"),
    CLOUD("/acervo"),
    SCRINIUM("/scrinium"),
    ARCA("/arca"),
}
