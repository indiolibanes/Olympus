package org.rhea.workspace

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.webkit.MimeTypeMap
import java.io.IOException
import java.net.URLDecoder
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.json.JSONObject

private fun JSONObject.text(name: String) = if (isNull(name)) "" else optString(name)

/** One illustration offered by the source, with the signed selection the workspace issued for it. */
internal class IrisItem(value: JSONObject) {
    class Artist(val name: String, val id: String)

    val token = value.text("token")
    val historyKey = value.text("historyKey")
    val title = value.text("title")
    val name = value.text("name")
    val page = value.text("page")
    val source = value.text("source")
    val size = value.optLong("size")
    val postId = value.optLong("postId")
    val md5 = value.text("md5")
    val platform = value.text("platform")
    val adult = value.opt("adult") == true
    val ai = value.opt("ai") == true
    val sourceDeleted = value.opt("sourceDeleted") == true
    val artists = value.objects("artists").map { Artist(it.text("name"), it.text("id")) }
    val label get() = title.ifEmpty { artists.firstOrNull()?.name?.replace('_', ' ').orEmpty() }.ifEmpty { name }
        .ifEmpty { "Ilustração" }
    /** Only originals from Danbooru and Pixiv have a place in the Drive collection. */
    val archivable get() = token.isNotEmpty() && (platform == "danbooru" || platform == "pixiv") && artists.size == 1
}

internal class IrisPage(val label: String, val items: List<IrisItem>, val next: Any?, val omitted: Int,
    val canFavorite: Boolean, val follow: Followed?)

internal class PixivSourceWork(val work: String, val post: Long)

internal class IrisDownload(val name: String, val mime: String, val bytes: ByteArray)

/** The Íris endpoint the web page uses, called with this device's workspace session. */
internal class IrisSource(private val access: NativeAccess) {
    suspend fun scan(url: String, before: Any?, hideAdult: Boolean, hideAi: Boolean, deleted: Boolean): IrisPage {
        val data = JSONObject().put("mode", "scan").put("url", url).put("hideAdult", hideAdult).put("hideAi", hideAi)
            .put("includeDeleted", deleted)
        if (before != null) data.put("before", before)
        val result = access.request(PATH, data)
        return IrisPage(result.text("label"), result.objects("items").map(::IrisItem),
            if (result.isNull("next")) null else result.get("next"),
            result.optJSONArray("omissions")?.length() ?: 0, result.optBoolean("canFavoriteAtSource"), follow(result))
    }

    private fun follow(result: JSONObject): Followed? = result.optJSONObject("follow")?.let {
        val latest = it.optLong("latestId", -1)
        if (latest < 0) null else Followed(it.text("tag"), it.text("url"), latest)
    }

    /** The tag behind a profile or search, with its newest post as the starting point. */
    suspend fun followable(url: String): Followed {
        val result = access.request(PATH, JSONObject().put("mode", "scan").put("url", url)
            .put("followPreview", true).put("latestOnly", true).put("hideAdult", false).put("hideAi", false))
        return follow(result) ?: throw IOException("A fonte não retornou uma tag válida para acompanhar.")
    }

    /** Posts newer than the last one seen, and the newest id of this answer. */
    suspend fun newPosts(row: Followed): Pair<List<NewPost>, Long> {
        val result = access.request(PATH, JSONObject().put("mode", "scan").put("url", row.url)
            .put("after", row.after).put("hideAdult", false).put("hideAi", false))
        val posts = result.objects("items").map {
            NewPost(it.text("page"), it.optLong("postId"), it.opt("adult") == true, it.opt("ai") == true)
        }.filter { it.postId > row.after && it.page.startsWith("https://") }
        return posts to (follow(result)?.after ?: row.after)
    }

    suspend fun wallpaperCharacters(work: String): Pair<List<WallCharacter>, Set<String>> {
        val result = access.request(PATH, JSONObject().put("mode", "wallpaper-characters").put("work", work))
        val liked = result.optJSONArray("liked")
        return result.objects("characters").map {
            WallCharacter(it.text("tag"), it.text("name"), it.optBoolean("favorite"), it.optInt("total"))
        } to (0 until (liked?.length() ?: 0)).map { liked!!.getString(it) }.toSet()
    }

    suspend fun wallpaperPosts(ids: List<String>): Map<String, WallPost> {
        val result = access.request(PATH, JSONObject().put("mode", "wallpaper-posts")
            .put("ids", org.json.JSONArray(ids)))
        return result.objects("posts").associate {
            it.optLong("id").toString() to WallPost(it.text("rating"), it.text("tag_string"),
                it.text("tag_string_general"), it.text("tag_string_character"))
        }
    }

    /** The Pixiv work Danbooru records behind each checksum. */
    suspend fun pixivWorksOf(checksums: List<String>): Map<String, PixivSourceWork> {
        val works = access.request(PATH, JSONObject().put("mode", "pixiv-sources")
            .put("md5", org.json.JSONArray(checksums))).optJSONObject("works") ?: return emptyMap()
        return works.keys().asSequence().associateWith { key ->
            works.getJSONObject(key).let { PixivSourceWork(it.getString("work"), it.optLong("post")) }
        }
    }

    suspend fun wallpaperPixiv(id: String): WallPixiv {
        val result = access.request(PATH, JSONObject().put("mode", "wallpaper-pixiv").put("id", id))
        val tags = result.optJSONArray("tags")
        return WallPixiv((0 until (tags?.length() ?: 0)).flatMap { index ->
            val value = tags!!.opt(index)
            if (value is JSONObject) listOf(value.text("tag"), value.text("en"), value.text("text")) else listOf(value.toString())
        }.filter { it.isNotEmpty() }, result.text("rating"))
    }

    /** The artist's name and every work id, newest first, from one light reading of the profile. */
    suspend fun pixivWorks(user: String): Pair<String, List<String>> {
        val result = access.request(PATH, JSONObject().put("mode", "pixiv-works").put("user", user))
        val works = result.optJSONArray("works") ?: throw IOException("A Íris não informou as obras deste artista.")
        return result.text("name") to (0 until works.length()).map { works.getString(it) }
    }

    suspend fun original(item: IrisItem): IrisDownload {
        val response = access.bytes(PATH, limit = MAX_FILE,
            data = JSONObject().put("mode", "file").put("token", item.token))
        val mime = response.header("Content-Type")?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (!mime.startsWith("image/")) throw IOException("A fonte não retornou uma imagem.")
        return IrisDownload(fileName(item, response.header("Content-Disposition"), mime), mime, response.bytes)
    }

    suspend fun identify(item: IrisItem): String {
        val result = access.request(PATH, JSONObject().put("mode", "identify").put("token", item.token))
        val match = result.optJSONObject("match")
        val notes = result.optJSONArray("notes")?.let { list -> (0 until list.length()).joinToString("\n") { list.optString(it) } }
        return if (match == null) "Nenhum personagem reconhecido." + (notes?.takeIf { it.isNotEmpty() }?.let { "\n\n$it" } ?: "")
            else "${match.text("name")}\n${match.text("kind")} · ${(match.optDouble("score", 0.0) * 100).toInt()}% de semelhança"
    }

    suspend fun favorite(item: IrisItem) {
        access.request(PATH, JSONObject().put("mode", "favorite").put("token", item.token))
    }

    private fun fileName(item: IrisItem, disposition: String?, mime: String): String {
        val declared = disposition?.substringAfter("filename*=UTF-8''", "")?.substringBefore(';')
            ?.takeIf { it.isNotBlank() }?.let { runCatching { URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrNull() }
        val original = declared ?: item.name.ifEmpty { "iris-${item.historyKey.take(12)}" }
        val extension = original.substringAfterLast('.', "").lowercase(Locale.ROOT).takeIf { it.length in 3..4 }
            ?: MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "jpg"
        // Danbooru names are hashes; the post number is what later links the file back to its source.
        if (item.platform == "danbooru" && item.postId > 0) {
            val who = item.title.ifEmpty { item.artists.firstOrNull()?.name.orEmpty() }.take(80)
            return cleanDocumentName("$who danbooru-${item.postId}.$extension".trim())
        }
        return cleanDocumentName(if (original.contains('.')) original else "$original.$extension")
    }

    private companion object {
        const val PATH = "/api/rhea/iris"
        const val MAX_FILE = 60_000_000
    }
}

internal class NewPost(val page: String, val postId: Long, val adult: Boolean, val ai: Boolean)

/**
 * Sends originals to the same artist folders the web Íris uses: Illusts/Danbooru or Illusts/Shaft,
 * through the Íris upload routes, which only accept images inside that collection.
 */
internal class DriveNotConnected : IOException("Conecte sua conta Google no módulo Google Drive.")

/**
 * Shaft keeps its own "illusts" folder, which may hold a folder named after a collection. That inner folder
 * is part of the library, not a second one. Same rule as the web's findIllustrationLibrary.
 */
internal fun outsideShaft(found: List<Pair<DriveItem, List<DriveItem>>>): List<Pair<DriveItem, List<DriveItem>>> {
    val shafts = found.flatMap { it.second }.filter { it.name.trim().equals("Shaft", ignoreCase = true) }
        .map { it.id }.toSet()
    return found.filterNot { it.first.parent in shafts }
}

internal class IrisDrive(private val drive: NativeDrive) {
    private var account = ""
    private var branches: Map<String, DriveItem>? = null
    private var libraryRoot: String? = null
    private var mappings: List<JSONObject>? = null
    private val folders = mutableMapOf<String, String>()
    private val shelves = mutableMapOf<String, List<DriveItem>>()
    private val lookup = Mutex()

    private suspend fun folderPages(folder: String = "root", search: String = ""): List<DriveItem> {
        val found = mutableListOf<DriveItem>()
        val pages = mutableSetOf<String>()
        var page = ""
        do {
            if (!pages.add(page) || pages.size > 200) throw IOException("A listagem do Drive ficou incompleta.")
            val listing = drive.listing(folder, search, page = page, kind = "folder")
            if (!listing.connected) throw DriveNotConnected()
            if (account.isNotEmpty() && account != listing.account) throw IOException("A conta do Drive mudou.")
            account = listing.account
            found += listing.files.filter { it.folder }
            page = listing.next
        } while (page.isNotEmpty())
        return found
    }

    private fun List<DriveItem>.only(name: String, where: String): DriveItem? {
        val matches = filter { it.name.trim().equals(name, ignoreCase = true) }.distinctBy { it.id }
        if (matches.size > 1) throw IOException("Há mais de uma pasta $name em $where.")
        return matches.singleOrNull()
    }

    private suspend fun library(): Map<String, DriveItem> {
        branches?.let { return it }
        val found = mutableListOf<Pair<DriveItem, List<DriveItem>>>()
        for (root in folderPages(search = "Illusts").filter { it.name.trim().equals("Illusts", ignoreCase = true) }) {
            val children = folderPages(root.id)
            if (children.any { it.name.trim().lowercase(Locale.ROOT) in listOf("portfolio", "shaft", "danbooru") }) {
                found += root to children
            }
        }
        val libraries = outsideShaft(found)
        if (libraries.size > 1) throw IOException("Mais de uma pasta Illusts contém coleções de ilustrações.")
        val (root, children) = libraries.singleOrNull() ?: throw IOException("A pasta Illusts precisa existir no Meu Drive.")
        val result = mutableMapOf<String, DriveItem>()
        children.only("Danbooru", "Illusts")?.let { result["Danbooru"] = it }
        children.only("Shaft", "Illusts")?.let { shaft ->
            result["Shaft"] = shaft
            val inner = folderPages(shaft.id)
            inner.only("Illusts", "Illusts/Shaft")?.let { result["Shaft/Illusts"] = it }
            inner.only("Ugoira", "Illusts/Shaft")?.let { result["Shaft/Ugoira"] = it }
        }
        libraryRoot = root.id
        return result.also { branches = it }
    }

    private fun headers() = mapOf("X-Rhea-Account" to account)

    private suspend fun filePages(folder: String): List<DriveItem> {
        val found = mutableListOf<DriveItem>()
        val pages = mutableSetOf<String>()
        var page = ""
        do {
            if (!pages.add(page) || pages.size > 200) throw IOException("A listagem do Drive ficou incompleta.")
            val listing = drive.listing(folder, page = page, bulk = true)
            if (!listing.connected) throw IOException("Conecte sua conta Google no módulo Google Drive.")
            if (account != listing.account) throw IOException("A conta do Drive mudou.")
            found += listing.files
            page = listing.next
        } while (page.isNotEmpty())
        return found
    }

    suspend fun metadataCatalog(): IrisMetadataCatalog = lookup.withLock {
        val folders = library()
        IrisMetadataCatalog(account, requireNotNull(libraryRoot), folders)
    }

    suspend fun metadataChildren(folder: DriveItem): List<DriveItem> = lookup.withLock {
        filePages(folder.id).filter { it.folder && it.parent == folder.id }.distinctBy(DriveItem::id)
    }

    /**
     * The files that sit outside an artist folder: directly in a collection, or in a Shaft subfolder that
     * names no artist. They are read first because they are the ones most in need of a name and a place.
     */
    suspend fun metadataLooseTargets(catalog: IrisMetadataCatalog, progress: (String) -> Unit): List<IrisMetadataTarget> =
        lookup.withLock {
            val found = linkedMapOf<String, IrisMetadataTarget>()
            for (branch in listOf("Shaft/Illusts", "Shaft/Ugoira", "Danbooru")) {
                val root = catalog.branches[branch] ?: continue
                val path = "Illusts/$branch"
                progress(path)
                val queue = ArrayDeque(listOf(root to path))
                while (queue.isNotEmpty()) {
                    val (current, currentPath) = queue.removeFirst()
                    for (entry in filePages(current.id)) {
                        if (entry.parent != current.id) continue
                        if (entry.folder) {
                            if (current.id == root.id && branch != "Danbooru" && artistId(entry.name) == null) {
                                queue += entry to "$currentPath/${entry.name}"
                            }
                        } else if (entry.mime.startsWith("image/") || entry.mime.startsWith("video/")) {
                            found[entry.id] = IrisMetadataTarget(entry, current, currentPath)
                        }
                    }
                }
            }
            found.values.filter { isGenericName(it.file.name) || "/Shaft/" in it.path }
        }

    suspend fun metadataTargets(
        catalog: IrisMetadataCatalog,
        folder: DriveItem,
        path: String,
        progress: (String) -> Unit,
    ): List<IrisMetadataTarget> = lookup.withLock {
        val allowed = listOfNotNull(catalog.branches["Shaft/Illusts"], catalog.branches["Shaft/Ugoira"])
            .mapTo(mutableSetOf(), DriveItem::id)
        val shaft = catalog.branches["Shaft"]?.id
        val queue = ArrayDeque(listOf(folder to path))
        val seen = mutableSetOf<String>()
        val found = linkedMapOf<String, IrisMetadataTarget>()
        while (queue.isNotEmpty()) {
            kotlinx.coroutines.currentCoroutineContext().ensureActive()
            val (current, currentPath) = queue.removeFirst()
            if (!seen.add(current.id)) continue
            progress(currentPath)
            for (entry in filePages(current.id)) {
                if (entry.parent != current.id) continue
                if (entry.folder) {
                    if (current.id != shaft || entry.id in allowed) queue += entry to "$currentPath/${entry.name}"
                } else if (entry.mime.startsWith("image/") || entry.mime.startsWith("video/")) {
                    found[entry.id] = IrisMetadataTarget(entry, current, currentPath)
                }
            }
        }
        found.values.toList()
    }

    /**
     * What the collection already keeps for one artist: their folders in each branch plus the files
     * left loose there. [pixiv] is the Pixiv user id; [names] are the Danbooru artist tags.
     */
    suspend fun kept(pixiv: String?, names: Set<String>): List<DriveItem> = lookup.withLock {
        val roots = library().let { all ->
            (if (pixiv != null) listOf("Shaft/Illusts", "Shaft/Ugoira") else listOf("Danbooru")).mapNotNull { all[it] }
        }
        val known = mappings ?: access.request("/api/rhea/mobile-drive-iris-targets", JSONObject(), headers())
            .objects("artists").also { mappings = it }
        val mapped = known.filter { if (pixiv != null) it.text("pixiv") == pixiv else it.text("tag") in names }
            .map { it.text("folder") }.toSet()
        val wanted = names.mapTo(mutableSetOf()) {
            cleanDocumentName(it.replace(Regex("[<>:\"|?*]"), "_").trim(' ', '.')).take(100).lowercase(Locale.ROOT)
        }
        val result = mutableListOf<DriveItem>()
        for (root in roots) {
            val contents = filePages(root.id)
            result += contents.filterNot { it.folder }
            val folders = contents.filter { it.folder }.filter {
                it.id in mapped || if (pixiv != null) artistId(it.name) == pixiv
                    else it.name.trim().lowercase(Locale.ROOT) in wanted
            }
            for (folder in folders) result += filePages(folder.id).filterNot { it.folder }
        }
        result
    }

    /** Every artist folder of the Shaft collection, with the Pixiv id recorded for it when there is one. */
    suspend fun shaftArtists(): List<Pair<String, String?>> = lookup.withLock {
        val all = library()
        val recorded = (mappings ?: access.request("/api/rhea/mobile-drive-iris-targets", JSONObject(), headers())
            .objects("artists").also { mappings = it })
            .filter { it.text("pixiv").isNotEmpty() }.associate { it.text("folder") to it.text("pixiv") }
        listOfNotNull(all["Shaft/Illusts"], all["Shaft/Ugoira"])
            .flatMap { folderPages(it.id) }.map { it.name to recorded[it.id] }
    }

    /** Images of the whole Illusts collection, with the pixel size Drive reports. */
    suspend fun illustrations(progress: (String, Int) -> Unit): Pair<String, List<WallFile>> = lookup.withLock {
        val roots = folderPages(search = "Illusts").filter { it.name.trim().equals("Illusts", ignoreCase = true) }
        val queue = ArrayDeque(roots.map { it to 0 })
        if (queue.isEmpty()) throw IOException("A pasta Illusts precisa existir no Meu Drive.")
        val seen = mutableSetOf<String>()
        val found = mutableListOf<WallFile>()
        while (queue.isNotEmpty() && found.size < 60_000) {
            val (folder, depth) = queue.removeFirst()
            if (!seen.add(folder.id)) continue
            progress(folder.name, found.size)
            for (item in filePages(folder.id)) {
                if (item.folder) { if (depth < 5) queue.add(item to depth + 1) }
                else if (item.mime.startsWith("image/") && item.width != null && item.height != null) {
                    found += WallFile(item.id, item.name, folder.name, item.width, item.height, true, item.version.orEmpty())
                }
            }
        }
        account to found
    }

    /** Shaft/Ugoira is made on the first animation instead of being required beforehand. */
    private suspend fun newAnimationFolder(branch: String): DriveItem? {
        val shaft = library()["Shaft"].takeIf { branch == "Shaft/Ugoira" } ?: return null
        val id = access.request("/api/rhea/mobile-drive-folder",
            JSONObject().put("account", account).put("parent", shaft.id).put("name", "Ugoira")).getString("id")
        return DriveItem(id, "Ugoira", "application/vnd.google-apps.folder", null, null)
            .also { branches = library() + (branch to it) }
    }

    /** Where a drawing by this Pixiv artist belongs, with the folder made when the artist is new. */
    suspend fun pixivFolder(artist: PixivArtist, mime: String): String = destination(IrisItem(JSONObject()
        .put("platform", "pixiv").put("artists", org.json.JSONArray()
            .put(JSONObject().put("name", artist.name).put("id", artist.id)))), mime)

    /** The artist folder an item belongs to, created when the artist is new. */
    private suspend fun destination(item: IrisItem, mime: String): String {
        val artist = item.artists.singleOrNull() ?: throw IOException("Confirme a autoria antes de enviar ao Drive.")
        val pixiv = artist.id.takeIf { item.platform == "pixiv" && it.matches(Regex("[1-9][0-9]{0,19}")) }
        if (item.platform == "pixiv" && pixiv == null) throw IOException("O Pixiv não informou o ID do artista.")
        val branch = when {
            item.platform == "danbooru" -> "Danbooru"
            mime == "image/gif" -> "Shaft/Ugoira"
            else -> "Shaft/Illusts"
        }
        val root = library()[branch] ?: newAnimationFolder(branch)
            ?: throw IOException("A pasta Illusts/$branch precisa existir no Meu Drive.")
        val key = branch + "|" + (pixiv ?: artist.name.trim().lowercase(Locale.ROOT))
        folders[key]?.let { return it }
        val known = mappings ?: access.request("/api/rhea/mobile-drive-iris-targets", JSONObject(), headers())
            .objects("artists").also { mappings = it }
        val mapped = known.filter { pixiv != null && it.text("pixiv") == pixiv }
            .ifEmpty { known.filter { item.platform == "danbooru" && it.text("tag") == artist.name } }
            .map { it.text("folder") }.distinct().singleOrNull()
        if (mapped != null) {
            val accepted = runCatching { target(mapped) }.getOrElse { error ->
                if (error is NativeApiError && error.status in listOf(403, 404)) null else throw error
            }
            if (accepted == branch) return mapped.also { folders[key] = it }
        }
        val name = if (pixiv != null) PixivArtist(pixiv, artist.name).folder()
            else cleanDocumentName(artist.name.replace(Regex("[<>:\"|?*]"), "_").trim(' ', '.')).take(100)
        val existing = shelves.getOrPut(root.id) { folderPages(root.id) }.filter {
            if (pixiv != null) artistId(it.name) == pixiv else it.name.trim().equals(name, ignoreCase = true)
        }.distinctBy { it.id }
        if (existing.size > 1) throw IOException("Há mais de uma pasta para ${artist.name}.")
        val id = existing.singleOrNull()?.id ?: access.request("/api/rhea/mobile-drive-folder",
            JSONObject().put("account", account).put("parent", root.id).put("name", name)).getString("id")
        if (target(id) != branch) throw IOException("A pasta do artista saiu da coleção.")
        return id.also { folders[key] = it }
    }

    private val access get() = drive.access

    private suspend fun target(id: String): String =
        access.request("/api/rhea/mobile-drive-iris-target", JSONObject().put("id", id), headers()).getString("branch")

    /** False when a file with this name is already in the artist folder. */
    suspend fun send(item: IrisItem, file: IrisDownload): Boolean {
        val parent = lookup.withLock { destination(item, file.mime) }
        val origins = org.json.JSONArray()
        listOf(item.page, item.source).distinct().filter { it.startsWith("https://") }.forEach { origins.put(it) }
        val reservation = try {
            access.request("/api/rhea/mobile-drive-iris-reserve", JSONObject().put("parent", parent)
                .put("name", file.name).put("size", file.bytes.size).put("mimeType", file.mime)
                .put("origins", origins), headers()).getString("reservation")
        } catch (error: NativeApiError) {
            // Already kept in the Pixiv collection: nothing to upload.
            if (error.code == "owned_on_pixiv") return false
            throw error
        }
        val start = try {
            access.request("/api/rhea/mobile-drive-iris-start", JSONObject(),
                headers() + ("X-Rhea-Reservation" to reservation))
        } catch (error: NativeApiError) {
            if (error.status == 409) return false
            throw error
        }
        if (start.has("file")) return true
        val ticket = start.getString("ticket")
        val chunk = start.getInt("chunkSize")
        if (chunk !in 262_144..8_388_608 || chunk % 262_144 != 0) throw IOException("Tamanho de trecho inválido.")
        var offset = 0
        while (offset < file.bytes.size) {
            val end = minOf(offset + chunk, file.bytes.size)
            val result = access.uploadChunk("/api/rhea/mobile-drive-iris-chunk", file.bytes.copyOfRange(offset, end),
                headers() + mapOf("X-Rhea-Upload" to ticket, "Content-Range" to "bytes $offset-${end - 1}/${file.bytes.size}"))
            if (result.has("file")) return end == file.bytes.size
            if (result.optLong("offset", -1) != end.toLong()) throw IOException("O Drive retornou um progresso inesperado.")
            offset = end
        }
        throw IOException("O envio terminou antes da confirmação do arquivo.")
    }
}

/** Batches keep running, with a notification, when the screen is left. */
internal object IrisTransfers {
    enum class Outcome { NONE, DONE, PARTIAL, PAUSED }

    data class State(val running: Boolean = false, val label: String = "", val done: Int = 0, val total: Int = 0,
        val notice: String = "", val finished: Int = 0, val drive: Boolean = false, val current: String = "",
        val outcome: Outcome = Outcome.NONE)

    /** Originals handled side by side: network time dominates, and three keeps memory bounded. */
    private const val PARALLEL = 3

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mutable = MutableStateFlow(State())
    val state = mutable.asStateFlow()
    private var job: Job? = null

    fun cancel() { job?.cancel() }

    private fun history(context: Context) = context.getSharedPreferences("iris-history", Context.MODE_PRIVATE)
    fun saved(context: Context, item: IrisItem) = history(context).contains("phone:" + item.historyKey)
    fun sent(context: Context, item: IrisItem) = history(context).contains("drive:" + item.historyKey)
    private fun mark(context: Context, kind: String, item: IrisItem) =
        history(context).edit().putBoolean("$kind:${item.historyKey}", true).apply()

    /** Writes each original into [tree], by default the library folder, where it can be organized. */
    fun save(context: Context, source: IrisSource, items: List<IrisItem>, tree: Uri) {
        val app = context.applicationContext
        var present = 0
        // The folder is checked and written by one item at a time; only the downloads overlap.
        val writing = Mutex()
        batch(context, "Salvando no aparelho", false, items, { saved ->
            "${images(saved)} no aparelho" + if (present > 0) " · $present já estavam na pasta" else ""
        }) { item ->
            val file = source.original(item)
            val written = writing.withLock { withContext(Dispatchers.IO) { write(app, tree, file) } }
            if (!written) present++
            mark(app, "phone", item)
            written
        }
    }

    fun send(context: Context, source: IrisSource, drive: NativeDrive, items: List<IrisItem>) {
        val app = context.applicationContext
        val target = IrisDrive(drive)
        var present = 0
        batch(context, "Enviando ao Drive", true, items, { sent ->
            "${images(sent)} no Drive" + if (present > 0) " · $present já estavam lá" else ""
        }) { item ->
            val sent = target.send(item, source.original(item))
            if (!sent) present++
            mark(app, "drive", item)
            sent
        }
    }

    private fun write(context: Context, tree: Uri, file: IrisDownload): Boolean {
        val resolver = context.contentResolver
        val root = DocumentsContract.getTreeDocumentId(tree)
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, root)
        resolver.query(children, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
            while (it.moveToNext()) if (it.getString(0).equals(file.name, ignoreCase = true)) return false
        } ?: throw IOException("Não foi possível ler a pasta de destino. Escolha-a novamente.")
        val parent = DocumentsContract.buildDocumentUriUsingTree(tree, root)
        val created = DocumentsContract.createDocument(resolver, parent, file.mime, file.name)
            ?: throw IOException("O Android não criou o arquivo na pasta escolhida.")
        var complete = false
        try {
            resolver.openOutputStream(created, "wt")?.use { it.write(file.bytes) }
                ?: throw IOException("Não foi possível gravar na pasta escolhida.")
            complete = true
        } finally {
            if (!complete) runCatching { DocumentsContract.deleteDocument(resolver, created) }
        }
        return true
    }

    /** One ZIP at [target], laid out by artist like the web download, with the origin of every file. */
    fun zip(context: Context, source: IrisSource, items: List<IrisItem>, target: Uri) {
        val app = context.applicationContext
        val paths = ArchivePaths()
        val origins = org.json.JSONArray()
        val writing = Mutex()
        var zip: ZipOutputStream? = null
        var files = 0
        batch(context, "Montando o ZIP", false, items, { saved -> "${images(saved)} no ZIP" }, end = {
            val open = zip
            if (open != null) {
                open.putNextEntry(ZipEntry("origens.json"))
                open.write(JSONObject().put("arquivos", origins).toString(2).toByteArray())
                open.closeEntry()
                open.close()
            }
            if (files == 0) runCatching { DocumentsContract.deleteDocument(app.contentResolver, target) }
        }) { item ->
            val file = source.original(item)
            writing.withLock {
                withContext(Dispatchers.IO) {
                    val open = zip ?: ZipOutputStream(app.contentResolver.openOutputStream(target, "wt")
                        ?: throw IOException("O local escolhido não está disponível.")).also {
                        // Images are already compressed.
                        it.setLevel(Deflater.NO_COMPRESSION)
                        zip = it
                    }
                    val path = paths.path(file.name, item.platform, item.artists.map { it.name to it.id },
                        item.sourceDeleted, item.adult, item.ai)
                    open.putNextEntry(ZipEntry(path))
                    open.write(file.bytes)
                    open.closeEntry()
                    origins.put(JSONObject().put("arquivo", path).put("pagina", item.page).put("fonte", item.source))
                    files++
                }
            }
            mark(app, "phone", item)
            true
        }
    }

    private fun batch(context: Context, label: String, drive: Boolean, items: List<IrisItem>, summary: (Int) -> String,
        end: () -> Unit = {}, step: suspend (IrisItem) -> Boolean) {
        if (mutable.value.running || items.isEmpty()) return
        val operation = LibraryWork.start(context, "Íris · $label", IrisActivity::class.java, ::cancel)
        if (operation == null) {
            mutable.update { it.copy(notice = "Aguarde a operação em andamento.", outcome = Outcome.NONE) }
            return
        }
        mutable.update { State(running = true, label = label, total = items.size, finished = it.finished, drive = drive) }
        job = scope.launch {
            var completed = 0
            var failed = 0
            var handled = 0
            var next = 0
            var stopped = false
            var reason = ""
            var cancelled = true
            try {
                // Workers share the queue on the main dispatcher, so the counters need no lock.
                List(minOf(PARALLEL, items.size)) {
                    launch {
                        while (!stopped && next < items.size) {
                            ensureActive()
                            val item = items[next++]
                            mutable.update { it.copy(current = item.label) }
                            try {
                                if (step(item)) completed++
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: NativeApiError) {
                                failed++
                                reason = error.message.orEmpty()
                                // An expired session or a requested pause would fail every item after this one.
                                if (error.status == 401 || error.status == 429) stopped = true
                            } catch (error: Exception) {
                                failed++
                                reason = error.message ?: "Não foi possível concluir um item."
                            }
                            handled++
                            mutable.update { it.copy(done = handled) }
                        }
                    }
                }.joinAll()
                cancelled = false
            } finally {
                val broken = runCatching(end).isFailure
                if (broken) { failed++; reason = "O arquivo final não pôde ser fechado." }
                val notice = buildString {
                    append(summary(completed))
                    if (failed > 0) append(" · ").append(counted(failed, "falha", "falhas")).append(": ").append(reason)
                }
                val outcome = when {
                    cancelled -> Outcome.PAUSED
                    failed > 0 -> Outcome.PARTIAL
                    else -> Outcome.DONE
                }
                mutable.update { it.copy(running = false, notice = notice, outcome = outcome, finished = it.finished + 1) }
                LibraryWork.finish(operation)
            }
        }
    }
}
