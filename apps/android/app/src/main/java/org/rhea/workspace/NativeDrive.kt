package org.rhea.workspace

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import java.io.File
import java.io.InputStream
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal data class DriveItem(val id: String, val name: String, val mime: String, val version: String?, val size: Long?,
    val md5: String? = null, val modified: String = "", val preview: Boolean = false,
    val width: Int? = null, val height: Int? = null, val parent: String? = null) {
    val folder get() = mime == "application/vnd.google-apps.folder"
}
internal data class DriveListing(
    val connected: Boolean,
    val account: String,
    val name: String,
    val folder: DriveItem?,
    val files: List<DriveItem>,
    val next: String,
)
internal data class DriveMove(val file: DriveItem, val destination: String)
internal data class CloudPlan(
    val account: String,
    val folder: DriveItem,
    val ready: List<DriveMove>,
    val pending: Int,
    val excluded: Int,
)
internal data class CloudWorkState(
    val origin: String = "",
    val stage: ShaftStage? = null,
    val progress: String = "",
    val plan: CloudPlan? = null,
    val notice: String = "",
    val sync: SyncPlan? = null,
    val cross: CrossPlan? = null,
)

internal class NativeDrive(context: Context, val workspace: AlphaWorkspace) {
    val access = NativeAccess(context, workspace)

    /** [kind] filters by type and [since] lists everything changed after a date, anywhere in the Drive. */
    suspend fun listing(folder: String = "root", search: String = "", view: String = "", page: String = "",
        kind: String = "", since: String = "", order: String = "", bulk: Boolean = false): DriveListing {
        val query = Uri.Builder().appendQueryParameter("list", "1").appendQueryParameter("folder", folder)
            .appendQueryParameter("search", search).appendQueryParameter("page", page)
            .appendQueryParameter("view", view).apply {
                if (kind.isNotEmpty()) appendQueryParameter("kind", kind)
                if (bulk) appendQueryParameter("bulk", "1")
                if (since.isNotEmpty()) appendQueryParameter("since", since)
                if (order.isNotEmpty()) appendQueryParameter("order", order)
            }.build().encodedQuery
        val data = access.request("/api/rhea/mobile-drive?$query")
        val files = data.optJSONArray("files") ?: JSONArray()
        return DriveListing(data.optBoolean("connected"), data.optString("account"), data.optString("name"),
            data.optJSONObject("folder")?.let(::item), (0 until files.length()).map { item(files.getJSONObject(it)) },
            data.optString("next"))
    }

    suspend fun move(plan: CloudPlan, items: List<DriveMove>): JSONArray {
        val payload = JSONArray()
        for (entry in items) {
            payload.put(JSONObject().put("id", entry.file.id).put("name", entry.file.name)
                .put("version", entry.file.version).put("destination", entry.destination))
        }
        return access.request("/api/rhea/mobile-drive-organize", JSONObject().put("account", plan.account)
            .put("folder", plan.folder.id).put("items", payload)).getJSONArray("changes")
    }

    fun irisMetadata(catalog: IrisMetadataCatalog, shelves: IrisDrive): IrisMetadataGateway = object : IrisMetadataGateway {
        private suspend fun request(target: IrisMetadataTarget, token: String? = null,
            pixiv: JSONArray? = null): JSONObject {
            val payload = JSONObject().put("account", catalog.account).put("root", catalog.root)
                .put("folder", target.folder.id).put("fileId", target.file.id).put("version", target.file.version)
                .put("mode", if (token == null) "preview" else "apply")
            if (token != null) payload.put("token", token)
            else payload.put("canAskPixiv", true).apply { if (pixiv != null) put("pixiv", pixiv) }
            return try {
                access.request("/api/rhea/mobile-drive-illustration-metadata", payload, readMillis = 90_000)
            } catch (error: NativeApiError) {
                // The server sometimes runs out of resources for one request; a preview is safe to ask again.
                if (error.status != 503 || token != null) throw error
                delay(3_000)
                access.request("/api/rhea/mobile-drive-illustration-metadata", payload, readMillis = 90_000)
            }
        }

        override suspend fun preview(target: IrisMetadataTarget): IrisMetadataRow {
            var data = request(target)
            // Pixiv refuses the server, so the phone reads each work the server asks for and sends it back.
            val answers = JSONArray()
            while (data.optString("needsPixiv").isNotEmpty() && answers.length() < 4) {
                val work = data.optString("needsPixiv")
                answers.put(withContext(Dispatchers.IO) { fetchPixivWork(work) })
                data = request(target, pixiv = answers)
            }
            if (data.optString("id") != target.file.id || data.optString("folder") != target.folder.id ||
                data.optString("version") != target.file.version) throw IOException("O Olympus devolveu uma prévia inválida.")
            val status = when (data.optString("state")) {
                "ready" -> IrisMetadataStatus.READY
                "current" -> IrisMetadataStatus.CURRENT
                "skipped" -> IrisMetadataStatus.PENDING
                else -> throw IOException("O Olympus devolveu uma prévia inválida.")
            }
            val details = data.optJSONObject("details")
            val loose = "/Shaft/" in target.path && artistId(target.folder.name) == null
            val owner = data.optJSONObject("artist")?.takeIf { loose }
                ?.let { PixivArtist(it.getString("id"), it.getString("name")) }
            val moveOnly = owner != null && status == IrisMetadataStatus.CURRENT
            return IrisMetadataRow(target, if (moveOnly) IrisMetadataStatus.READY else status, data.optString("newName"),
                listOf(data.optString("reason"), data.optString("note")).filter(String::isNotBlank).joinToString("\n"),
                details?.optString("source").orEmpty(),
                listOf("title", "artist", "rating", "tags", "published").map { details?.optString(it).orEmpty() }
                    .filter(String::isNotBlank).joinToString(" · "), data.optString("token"),
                if (status == IrisMetadataStatus.PENDING) null else owner, !moveOnly)
        }

        override suspend fun apply(row: IrisMetadataRow) {
            var version = row.target.file.version
            if (row.change) {
                val data = request(row.target, row.token)
                val file = data.optJSONObject("file")
                    ?: throw IOException("O Drive não confirmou a atualização deste arquivo.")
                if (data.optString("state") != "updated" || file.optString("id") != row.target.file.id ||
                    file.optString("parent") != row.target.folder.id || file.optString("name") != row.name) {
                    throw IOException("O Drive não confirmou a atualização deste arquivo.")
                }
                version = file.optString("version")
            }
            val owner = row.owner ?: return
            try {
                val folder = shelves.pixivFolder(owner, row.target.file.mime)
                access.request("/api/rhea/mobile-drive-move", JSONObject().put("account", catalog.account)
                    .put("folder", row.target.folder.id).put("fileId", row.target.file.id)
                    .put("version", version).put("destination", folder))
            } catch (error: IOException) {
                if (error is NativeApiError && (error.status == 401 || error.status == 429)) throw error
                val done = if (row.change) "Atualizado, mas não" else "Não"
                throw IOException("$done foi movido para ${owner.folder()}: ${error.message}")
            }
        }
    }

    private fun item(value: JSONObject) = DriveItem(value.getString("id"), value.getString("name"),
        value.getString("mimeType"), value.optString("version").takeUnless { it == "null" || it.isBlank() },
        if (value.isNull("size")) null else value.optLong("size", -1).takeIf { it >= 0 },
        value.optString("md5").takeIf { it.length == 32 },
        value.optString("modifiedAt").takeUnless { it == "null" }.orEmpty(), value.optBoolean("preview"),
        value.optInt("width").takeIf { it > 0 }, value.optInt("height").takeIf { it > 0 },
        value.optString("parent").takeUnless { it == "null" || it.isBlank() })
}

internal object CloudLibraryWork {
    private const val EVERYTHING_SINCE = "1970-01-01T00:00:00Z"
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val pause = AtomicBoolean()
    private val mutable = MutableStateFlow(CloudWorkState())
    val state = mutable.asStateFlow()

    fun scan(context: Context, drive: NativeDrive, folder: DriveItem) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.CHECKING) {
            val files = mutableListOf<DriveItem>()
            val pages = mutableSetOf<String>()
            var page = ""
            var account: String? = null
            var checked: DriveListing
            do {
                if (pause.get()) throw IOException("Leitura da pasta pausada.")
                if (!pages.add(page)) throw IOException("O Drive repetiu uma página.")
                checked = drive.listing(folder.id, page = page)
                if (!checked.connected || checked.folder?.id != folder.id) throw IOException("A pasta ou a sessão mudou.")
                if (account != null && account != checked.account) throw IOException("A conta mudou durante a leitura.")
                account = checked.account
                files += checked.files
                page = checked.next
                mutable.update { it.copy(progress = "${files.size} itens lidos") }
            } while (page.isNotEmpty())

            val images = files.filter { !it.folder && it.mime.startsWith("image/") && it.version != null }
            val byName = images.groupBy(DriveItem::name)
            val unique = byName.values.filter { it.size == 1 }.map { it.single() }
            val folders = files.filter(DriveItem::folder).mapNotNull { item ->
                artistId(item.name)?.let { it to item.name }
            }.groupBy({ it.first }, { it.second })
            val wanted = unique.mapNotNull { artworkId(it.name) }.toSet()
            val authors = withContext(Dispatchers.IO) {
                resolveShaftAuthors(app, wanted, pause::get) { done, total ->
                    mutable.update { it.copy(progress = "$done de $total obras consultadas") }
                }
            }
            val proposed = planShaftFiles(unique.map(DriveItem::name), ShaftIndex(folders, emptyMap(), emptyMap()),
                authors.authors, authors.unavailable)
            val ready = proposed.filter { it.disposition == ShaftDisposition.READY }.map { entry ->
                DriveMove(byName.getValue(entry.name).single(), requireNotNull(entry.folder))
            }
            val pending = proposed.count { it.disposition == ShaftDisposition.PENDING }
            mutable.update { it.copy(plan = CloudPlan(checked.account, folder, ready, pending,
                images.size - ready.size - pending), notice = authors.pause.orEmpty()) }
        }
    }

    fun move(context: Context, drive: NativeDrive, plan: CloudPlan) {
        run(context.applicationContext, drive, ShaftStage.MOVING, plan) {
            var moved = 0
            var skipped = 0
            val completed = mutableSetOf<String>()
            try {
                for (batch in plan.ready.chunked(5)) {
                    for (attempt in 0..3) {
                        if (pause.get()) break
                        val remaining = batch.filterNot { it.file.id in completed }
                        if (remaining.isEmpty()) break
                        val ids = remaining.mapTo(mutableSetOf()) { it.file.id }
                        val result = drive.move(plan, remaining)
                        for (index in 0 until result.length()) {
                            val row = result.getJSONObject(index)
                            val id = row.getString("id")
                            if (!ids.remove(id)) throw IOException("Resposta de movimentação inválida.")
                            when (row.getString("state")) {
                                "moved", "already_moved" -> { completed.add(id); moved++ }
                                "skipped" -> { completed.add(id); skipped++ }
                                "retry" -> Unit
                                else -> throw IOException("Resposta de movimentação inválida.")
                            }
                        }
                        mutable.update { it.copy(progress = "${moved + skipped} de ${plan.ready.size} arquivos processados") }
                        if (batch.any { it.file.id !in completed } && attempt < 3 && !pause.get()) {
                            delay(1000L shl attempt)
                        }
                    }
                    if (batch.any { it.file.id !in completed } || pause.get()) break
                }
                mutable.update { it.copy(notice = moveSummary(moved, 0, skipped, pause.get() || completed.size < plan.ready.size)) }
            } finally {
                mutable.update { it.copy(plan = plan.copy(ready = plan.ready.filterNot { row -> row.file.id in completed })) }
            }
        }
    }

    fun upload(context: Context, drive: NativeDrive, folder: DriveItem, account: String, source: Uri) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.MOVING) {
            mutable.update { it.copy(progress = "Preparando envio") }
            val resolver = app.contentResolver
            val (name, size) = withContext(Dispatchers.IO) {
                resolver.query(source, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                    ?.use { cursor ->
                        if (cursor.moveToFirst() && !cursor.isNull(1)) cursor.getString(0) to cursor.getLong(1) else null
                    } ?: throw IOException("O provedor não informou o tamanho do arquivo.")
            }
            val mime = withContext(Dispatchers.IO) { resolver.getType(source) } ?: "application/octet-stream"
            val confirmed = send(drive, folder.id, account, name, size, mime, "Enviando") { resolver.openInputStream(source) }
            mutable.update { it.copy(notice = if (confirmed) "Arquivo confirmado no Google Drive."
                else "O envio terminou antes da confirmação do arquivo.") }
        }
    }

    private suspend fun send(drive: NativeDrive, parent: String, account: String, name: String, size: Long, mime: String,
        label: String, open: () -> InputStream?): Boolean {
        val headers = mapOf("X-Rhea-Account" to account)
        val reservation = drive.access.request("/api/rhea/mobile-drive-reserve",
            JSONObject().put("parent", parent).put("name", name).put("size", size).put("mimeType", mime), headers)
            .getString("reservation")
        val start = drive.access.request("/api/rhea/mobile-drive-start", JSONObject(),
            headers + ("X-Rhea-Reservation" to reservation))
        if (start.has("file")) {
            return true
        }
        val ticket = start.getString("ticket")
        val chunk = start.getInt("chunkSize")
        if (chunk !in 262_144..8_388_608 || chunk % 262_144 != 0) throw IOException("Tamanho de trecho inválido.")
        var offset = 0L
        var confirmed = false
        withContext(Dispatchers.IO) {
            val input = open() ?: throw IOException("Não foi possível ler o arquivo selecionado.")
            input.use { file ->
                while (offset < size && !pause.get()) {
                    val count = minOf(chunk.toLong(), size - offset).toInt()
                    val bytes = ByteArray(count)
                    var filled = 0
                    while (filled < count) {
                        val read = file.read(bytes, filled, count - filled)
                        if (read <= 0) throw IOException("O arquivo mudou durante a leitura.")
                        filled += read
                    }
                    val end = offset + count
                    val result = drive.access.uploadChunk("/api/rhea/mobile-drive-chunk", bytes, headers + mapOf(
                        "X-Rhea-Upload" to ticket, "Content-Range" to "bytes $offset-${end - 1}/$size"))
                    if (result.has("file")) {
                        if (end != size) throw IOException("O Drive confirmou um tamanho inesperado.")
                        confirmed = true
                    } else if (result.optLong("offset", -1) != end) {
                        throw IOException("O Drive retornou um progresso inesperado.")
                    }
                    offset = end
                    mutable.update { it.copy(progress = "$label · ${100 * offset / size}%") }
                }
            }
        }
        return confirmed
    }

    private suspend fun everything(drive: NativeDrive, account: String?, folder: String = "root", search: String = "",
        kind: String = "", since: String = "", onPage: (Int) -> Unit = {}): DriveListing {
        val files = mutableListOf<DriveItem>()
        val pages = mutableSetOf<String>()
        var page = ""
        var expected = account
        var checked: DriveListing
        do {
            if (pause.get()) throw IOException("Comparação pausada.")
            if (!pages.add(page)) throw IOException("O Drive repetiu uma página.")
            checked = drive.listing(folder, search, page = page, kind = kind, since = since, bulk = true)
            if (!checked.connected) throw IOException("Reconecte sua conta Google.")
            if (expected != null && expected != checked.account) throw IOException("A conta mudou durante a leitura.")
            expected = checked.account
            files += checked.files
            page = checked.next
            onPage(files.size)
        } while (page.isNotEmpty())
        return checked.copy(files = files)
    }

    private fun child(listing: DriveListing, name: String): DriveItem? =
        listing.files.filter { it.folder && it.name.equals(name, ignoreCase = true) }.singleOrNull()

    /**
     * The Illusts/Shaft folder of this account. It walks down from My Drive first and only searches when
     * the collection lives somewhere else; the error says what was seen, so a different layout is visible.
     */
    private suspend fun shaftFolder(drive: NativeDrive): Pair<String, DriveListing> {
        var account: String? = null
        val seen = linkedSetOf<String>()
        suspend fun folders(folder: String = "root", search: String = "") =
            everything(drive, account, folder, search, kind = "folder").also { account = it.account }
        suspend fun shaftIn(illusts: DriveItem): DriveListing? {
            val inside = folders(illusts.id)
            seen += inside.files.map { it.name }
            return folderNamed(inside, "Shaft")?.let { everything(drive, account, it.id) }
        }
        val top = folderNamed(folders(), "Illusts")
        val found = listOfNotNull(top?.let { shaftIn(it) }).ifEmpty {
            folders(search = "Illusts").files
                .filter { it.folder && it.id != top?.id && it.name.trim().equals("Illusts", ignoreCase = true) }
                .mapNotNull { shaftIn(it) }
        }
        if (found.size > 1) throw IOException("Há mais de uma pasta Illusts/Shaft no Drive.")
        val shaft = found.singleOrNull() ?: throw IOException(
            if (seen.isEmpty()) "Não achei a pasta Illusts no Drive desta conta."
            else "Não achei Shaft dentro de Illusts. Pastas vistas: ${seen.take(8).joinToString()}.")
        return requireNotNull(account) to shaft
    }

    /** Artist folders may sit in Shaft/Illusts or straight in Shaft; animations keep their own folder. */
    private fun shaftBranch(shaft: DriveListing, animation: Boolean): DriveItem? =
        folderNamed(shaft, if (animation) "Ugoira" else "Illusts")
            ?: shaft.folder?.takeIf { !animation && shaft.files.any { it.folder && artistId(it.name) != null } }

    private fun folderNamed(listing: DriveListing, name: String): DriveItem? {
        val matches = listing.files.filter { it.folder && it.name.trim().equals(name, ignoreCase = true) }
        if (matches.size > 1) throw IOException("Há mais de uma pasta $name no mesmo lugar do Drive.")
        return matches.singleOrNull()
    }

    private suspend fun createIn(drive: NativeDrive, account: String, parent: String, name: String): DriveItem {
        val id = drive.access.request("/api/rhea/mobile-drive-folder",
            JSONObject().put("account", account).put("parent", parent).put("name", name)).getString("id")
        return DriveItem(id, name, "application/vnd.google-apps.folder", null, null)
    }

    private class Branch(val root: DriveItem, val artists: Map<String?, List<DriveItem>>, val loose: List<DriveItem>)

    private suspend fun branch(drive: NativeDrive, account: String, root: DriveItem): Branch {
        val listing = everything(drive, account, root.id)
        return Branch(root, listing.files.filter { it.folder && artistId(it.name) != null }.groupBy { artistId(it.name) },
            listing.files.filter { !it.folder })
    }

    private fun localStorage(app: Context): ShaftStorage {
        val prefs = app.getSharedPreferences("shaft", Context.MODE_PRIVATE)
        val tree = prefs.getString("folder", null) ?: prefs.getString("pictures", null)
            ?: throw IOException("Organize primeiro a pasta de imagens do celular.")
        return ShaftStorage(app, Uri.parse(tree))
    }

    /**
     * Compares every image of the phone folder with everything under Illusts. Drive is read as two flat lists
     * (folders and images), so no folder is opened or chosen and the number of artists does not slow it down.
     */
    fun compare(context: Context, drive: NativeDrive) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.CHECKING) {
            val storage = localStorage(app)
            val phone = AtomicInteger()
            val driveFolders = AtomicInteger()
            val driveImages = AtomicInteger()
            fun report() = mutable.update {
                it.copy(progress = "Celular: ${phone.get()} imagens · Drive: ${driveFolders.get()} pastas, " +
                    "${driveImages.get()} imagens")
            }
            report()
            // The phone and the two Drive lists do not depend on each other, so they are read together.
            val (local, folders, images) = coroutineScope {
                val local = async { storage.illustrations { phone.set(it); report() } }
                val folders = async {
                    everything(drive, null, kind = "folder", since = EVERYTHING_SINCE) { driveFolders.set(it); report() }
                }
                val images = async {
                    everything(drive, null, kind = "image", since = EVERYTHING_SINCE) { driveImages.set(it); report() }
                }
                Triple(local.await(), folders.await(), images.await())
            }
            if (local.isEmpty()) throw IOException("Não achei imagens em ${storage.label()}.")
            if (folders.account != images.account) throw IOException("A conta mudou durante a leitura.")
            val remote = illustsImages(folders.files, images.files)
            val plan = withContext(Dispatchers.IO) {
                val cache = HashCache(File(app.filesDir, "local-md5.tsv"))
                fun read(file: LocalArtwork) = cache.hash(file) {
                    if (pause.get()) throw IOException("Comparação pausada.")
                    runCatching { storage.open(file.id)?.use(::contentHash) }.getOrNull()
                }
                val pending = needingHash(local, remote)
                val checked = AtomicInteger()
                val gate = Semaphore(4)
                val hashes = try {
                    coroutineScope {
                        pending.map { file ->
                            async {
                                gate.withPermit {
                                    val hash = read(file)
                                    val done = checked.incrementAndGet()
                                    if (done % 20 == 0 || done == pending.size) mutable.update {
                                        it.copy(progress = "Conferindo o conteúdo: $done de ${pending.size}")
                                    }
                                    file.id to hash
                                }
                            }
                        }.awaitAll().toMap()
                    }
                } finally {
                    // A paused or interrupted comparison keeps what was already read.
                    runCatching(cache::save)
                }
                planDriveSync(folders.account, local, remote) { hashes[it.id] }
            }
            mutable.update { it.copy(sync = plan) }
        }
    }

    /** Same file in Illusts/Shaft (Pixiv) and Illusts/Danbooru. Reads names, sizes and checksums only. */
    fun cross(context: Context, drive: NativeDrive) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.CHECKING) {
            mutable.update { it.copy(progress = "Procurando as coleções") }
            val roots = everything(drive, null, search = "Illusts")
            val account = roots.account
            val found = roots.files.filter { it.folder && it.name.trim().equals("Illusts", ignoreCase = true) }
                .map { it to everything(drive, account, it.id) }
                .filter { (_, listing) -> folderNamed(listing, "Shaft") != null && folderNamed(listing, "Danbooru") != null }
            if (found.size > 1) throw IOException("Mais de uma pasta Illusts tem Shaft e Danbooru.")
            val (root, listing) = found.singleOrNull()
                ?: throw IOException("Preciso das pastas Illusts/Shaft e Illusts/Danbooru no Drive.")
            val shaft = everything(drive, account, folderNamed(listing, "Shaft")!!.id)
            var read = 0
            val gate = Semaphore(4)
            suspend fun collect(folder: DriveItem, depth: Int): List<CloudImage> = coroutineScope {
                val inside = gate.withPermit { everything(drive, account, folder.id).files }
                mutable.update { it.copy(progress = "${++read} pastas lidas") }
                inside.filter { !it.folder && it.mime in crossTypes }.map { CloudImage(it, folder.id, folder.name) } +
                    if (depth == 0) emptyList()
                    else inside.filter { it.folder }.map { async { collect(it, depth - 1) } }.awaitAll().flatten()
            }
            val pixiv = listOfNotNull(folderNamed(shaft, "Illusts"), folderNamed(shaft, "Ugoira"))
                .flatMap { collect(it, 2) }
            val booru = collect(folderNamed(listing, "Danbooru")!!, 2)
            val (listed, candidates) = planCross(pixiv, booru)
            val identical = withOwners(app, drive, listed)
            mutable.update {
                it.copy(cross = CrossPlan(account, root.id, pixiv.size, booru.size, identical, candidates, false))
            }
        }
    }

    /**
     * Who made each drawing that sits outside an artist folder. Danbooru names the Pixiv work through the
     * workspace; Pixiv is asked by the phone itself, because it refuses requests coming from the server.
     */
    private suspend fun withOwners(context: Context, drive: NativeDrive, matches: List<CrossMatch>): List<CrossMatch> {
        val wanted = matches.filter { artistId(it.pixiv.folderName) == null }.mapNotNull { it.booru.item.md5 }.distinct()
        val works = mutableMapOf<String, PixivSourceWork>()
        val unasked = mutableSetOf<String>()
        var done = 0
        var failures = 0
        for (batch in wanted.chunked(5)) {
            mutable.update { it.copy(progress = "Procurando a origem no Danbooru: $done de ${wanted.size}") }
            var found: Map<String, PixivSourceWork>? = null
            var attempts = 0
            while (found == null && attempts < 2 && failures < 3 && !pause.get()) {
                attempts++
                try {
                    found = IrisSource(drive.access).pixivWorksOf(batch)
                } catch (error: IOException) {
                    if (error is NativeApiError && error.status == 401) throw error
                }
            }
            if (found == null) {
                failures++
                unasked.addAll(batch)
            } else {
                failures = 0
                works.putAll(found)
            }
            done += batch.size
        }
        val lookup = withContext(Dispatchers.IO) {
            resolveShaftAuthors(context, works.values.mapTo(mutableSetOf()) { it.work }, { pause.get() }) { read, total ->
                mutable.update { it.copy(progress = "Consultando o Pixiv: $read de $total") }
            }
        }
        val waiting = unasked + works.filterValues { it.work !in lookup.authors && it.work !in lookup.unavailable }.keys
        if (waiting.isNotEmpty()) {
            val why = lookup.pause ?: "A origem de alguns desenhos não pôde ser consultada."
            mutable.update { it.copy(notice = "$why Os pares sem resposta começam desmarcados.") }
        }
        return matches.map { match ->
            val md5 = match.booru.item.md5
            val source = works[md5]
            val artist = source?.let { lookup.authors[it.work] }
            when {
                artistId(match.pixiv.folderName) != null -> match
                artist != null -> match.copy(owner = artist, post = source.post)
                else -> match.copy(pending = md5 in waiting)
            }
        }
    }

    /** Looks at the picture itself for copies that were saved differently but keep the same pixel size. */
    fun crossVisual(context: Context, drive: NativeDrive, plan: CrossPlan) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.CHECKING, cross = plan) {
            val files = plan.candidates.flatMap { it.others + it.booru }.distinctBy { it.item.id }
            var done = 0
            var unreadable = 0
            val gate = Semaphore(4)
            val pictures = coroutineScope {
                files.map { file ->
                    async {
                        gate.withPermit {
                            if (pause.get()) throw IOException("Comparação pausada.")
                            val pixels = try {
                                pixelsOf(drive.access.bytes("/api/rhea/mobile-drive-image?id=${Uri.encode(file.item.id)}",
                                    limit = 12 * 1024 * 1024).bytes)
                            } catch (error: IOException) {
                                if (error is NativeApiError && error.status == 401) throw error
                                null
                            }
                            if (pixels == null) unreadable++
                            mutable.update { it.copy(progress = "${++done} de ${files.size} imagens olhadas") }
                            file.item.id to pixels
                        }
                    }
                }.awaitAll().toMap()
            }
            val visual = plan.candidates.mapNotNull { candidate ->
                val copy = pictures[candidate.booru.item.id] ?: return@mapNotNull null
                candidate.others.firstOrNull { other -> pictures[other.item.id]?.let { samePicture(it, copy) } == true }
                    ?.let { CrossMatch(it, candidate.booru, identical = false) }
            }
            val sorted = withOwners(app, drive, visual)
            mutable.update {
                it.copy(cross = plan.copy(matches = plan.matches + sorted, candidates = emptyList(), looked = true),
                    notice = if (unreadable == 0) "" else
                        counted(unreadable, "imagem não pôde ser olhada.", "imagens não puderam ser olhadas."))
            }
        }
    }

    private suspend fun pixelsOf(bytes: ByteArray): IntArray? = withContext(Dispatchers.Default) {
        val bitmap = Thumbnails.decode(bytes, COMPARED_SIDE) ?: return@withContext null
        val small = Bitmap.createScaledBitmap(bitmap, COMPARED_SIDE, COMPARED_SIDE, true)
        IntArray(COMPARED_SIDE * COMPARED_SIDE).also { small.getPixels(it, 0, COMPARED_SIDE, 0, 0, COMPARED_SIDE, COMPARED_SIDE) }
    }

    /** The repeated copy goes to the Drive trash; the server keeps its source links on the file that stays. */
    fun trashCopies(context: Context, drive: NativeDrive, plan: CrossPlan, chosen: Set<String>) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.MOVING, cross = plan) {
            val rows = plan.matches.filter { it.booru.item.id in chosen }
            val versions = mutableMapOf<String, String>()
            val folders = mutableMapOf<String, String>()
            val handled = mutableSetOf<String>()
            val shelves = IrisDrive(drive)
            var done = 0
            var moved = 0
            var refused = ""
            try {
                for (row in rows) {
                    if (pause.get()) break
                    val keeper = row.keeper.item
                    try {
                        // The drawing reaches its artist's folder before the other copy leaves.
                        val owner = row.owner
                        if (row.action == CrossAction.MOVE_TO_ARTIST && owner != null && keeper.id !in folders) {
                            val folder = shelves.pixivFolder(owner, keeper.mime)
                            val answer = drive.access.request("/api/rhea/mobile-drive-move", JSONObject()
                                .put("account", plan.account).put("folder", row.keeper.folderId).put("fileId", keeper.id)
                                .put("version", versions[keeper.id] ?: keeper.version).put("destination", folder))
                            versions[keeper.id] = answer.getString("version")
                            folders[keeper.id] = folder
                            moved++
                        }
                        val answer = drive.access.request("/api/rhea/mobile-drive-trash", JSONObject()
                            .put("account", plan.account).put("fileId", row.leaving.item.id)
                            .put("version", row.leaving.item.version)
                            .put("duplicate", JSONObject().put("rootId", plan.rootId).put("parent", row.leaving.folderId)
                                .put("keeperId", keeper.id).put("keeperVersion", versions[keeper.id] ?: keeper.version)
                                .put("keeperParent", folders[keeper.id] ?: row.keeper.folderId)
                                .apply { if (row.post > 0) put("post", row.post) }))
                        // Keeping the source links changes the kept file's revision.
                        answer.optJSONObject("keeper")?.optString("version")?.takeIf { it.isNotBlank() && it != "null" }
                            ?.let { versions[keeper.id] = it }
                        handled.add(row.booru.item.id)
                    } catch (error: NativeApiError) {
                        if (error.status == 401 || error.status == 429) throw error
                        refused = error.message.orEmpty()
                    } catch (error: IOException) {
                        refused = error.message.orEmpty()
                    }
                    mutable.update { it.copy(progress = "${++done} de ${rows.size} conferidas") }
                }
            } finally {
                mutable.update { state ->
                    state.copy(cross = plan.copy(matches = plan.matches.filterNot { it.booru.item.id in handled }),
                        notice = listOf(counted(handled.size, "cópia repetida foi para a lixeira do Drive.",
                            "cópias repetidas foram para a lixeira do Drive."),
                            if (moved == 0) "" else counted(moved, "desenho foi para a pasta do artista.",
                                "desenhos foram para as pastas dos artistas."), refused)
                            .filter { it.isNotBlank() }.joinToString(" "))
                }
            }
        }
    }

    fun send(context: Context, drive: NativeDrive, plan: SyncPlan) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.MOVING, sync = plan) {
            val storage = localStorage(app)
            val (account, shaft) = shaftFolder(drive)
            if (account != plan.account) throw IOException("A conta mudou desde a comparação.")
            val branches = mutableMapOf<Boolean, Branch>()
            val folders = mutableMapOf<Pair<Boolean, String?>, String>()
            var sent = 0
            try {
                for (file in plan.upload) {
                    if (pause.get()) break
                    val key = syncKey(file)
                    val folder = folders[key] ?: run {
                        val animation = key.first
                        val name = if (animation) "Ugoira" else "Illusts"
                        val branch = branches[animation] ?: branch(drive, account,
                            shaftBranch(shaft, animation) ?: createIn(drive, account, shaft.folder?.id
                                ?: throw IOException("A pasta Illusts/Shaft não está mais no Drive."), name))
                            .also { branches[animation] = it }
                        val existing = branch.artists[key.second].orEmpty()
                        if (existing.size > 1) throw IOException("Há duas pastas no Drive para ${file.folder}.")
                        val id = existing.singleOrNull()?.id ?: drive.access.request("/api/rhea/mobile-drive-folder",
                            JSONObject().put("account", account).put("parent", branch.root.id).put("name", file.folder))
                            .getString("id")
                        folders[key] = id
                        id
                    }
                    val mime = MimeTypeMap.getSingleton()
                        .getMimeTypeFromExtension(file.name.substringAfterLast('.').lowercase(Locale.ROOT))
                        ?: "application/octet-stream"
                    if (!send(drive, folder, account, file.name, file.size, mime, "${sent + 1} de ${plan.upload.size}") {
                            storage.open(file.id)
                        }) break
                    sent++
                }
            } finally {
                mutable.update { it.copy(sync = plan.copy(upload = plan.upload.drop(sent)),
                    notice = counted(sent, "imagem enviada ao Drive.", "imagens enviadas ao Drive.")) }
            }
        }
    }

    /** Permanent on the device, so each Drive copy and local file is checked again first. */
    fun deleteDuplicates(context: Context, drive: NativeDrive, plan: SyncPlan) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.MOVING, sync = plan) {
            val storage = localStorage(app)
            val listings = mutableMapOf<String, List<DriveItem>>()
            val deleted = mutableSetOf<String>()
            var done = 0
            try {
                for (row in plan.duplicates) {
                    if (pause.get()) break
                    val current = listings[row.folderId] ?: everything(drive, plan.account, row.folderId).files
                        .also { listings[row.folderId] = it }
                    val remoteStillThere = current.any { it.id == row.remote.id && it.md5 == row.remote.md5 }
                    val removed = remoteStillThere && withContext(Dispatchers.IO) {
                        storage.open(row.local.id)?.use(::contentHash) == row.remote.md5 && storage.delete(row.local.id)
                    }
                    if (removed) deleted.add(row.local.id)
                    mutable.update { it.copy(progress = "${++done} de ${plan.duplicates.size} conferidas") }
                }
            } finally {
                mutable.update { it.copy(sync = plan.copy(duplicates = plan.duplicates.filterNot { row -> row.local.id in deleted }),
                    notice = counted(deleted.size, "duplicada excluída do aparelho.", "duplicadas excluídas do aparelho.")) }
            }
        }
    }

    fun download(context: Context, drive: NativeDrive, file: DriveItem, account: String, destination: Uri) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.MOVING) {
            try {
                val query = Uri.Builder().appendQueryParameter("id", file.id).build().encodedQuery
                drive.access.download("/api/rhea/mobile-drive-download?$query", account) { input ->
                    val output = app.contentResolver.openOutputStream(destination, "wt")
                        ?: throw IOException("O local escolhido não está disponível.")
                    output.use {
                        val buffer = ByteArray(64 * 1024)
                        var total = 0L
                        var previous = -1L
                        while (!pause.get()) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            output.write(buffer, 0, count)
                            total += count
                            val percent = file.size?.takeIf { it > 0 }?.let { 100 * total / it } ?: 0
                            if (percent != previous) {
                                mutable.update { state -> state.copy(progress = "Baixando · $percent%") }
                                previous = percent
                            }
                        }
                        if (pause.get()) throw IOException("Download interrompido.")
                        if (file.size != null && file.size != total) throw IOException("O tamanho do download não confere.")
                    }
                }
            } catch (error: Exception) {
                withContext(kotlinx.coroutines.NonCancellable + Dispatchers.IO) {
                    runCatching { DocumentsContract.deleteDocument(app.contentResolver, destination) }
                }
                throw error
            }
            mutable.update { it.copy(notice = "Arquivo salvo no local escolhido.") }
        }
    }

    private fun run(context: Context, drive: NativeDrive, stage: ShaftStage, plan: CloudPlan? = null,
        sync: SyncPlan? = null, cross: CrossPlan? = null, execute: suspend () -> Unit) {
        if (mutable.value.stage != null) return
        val origin = drive.workspace.connectionKey
        val operation = LibraryWork.start(context, "Organizar biblioteca · Drive", NativeDriveActivity::class.java) {
            pause.set(true)
        }
        if (operation == null) {
            mutable.value = CloudWorkState(origin, plan = plan, sync = sync, cross = cross,
                notice = "Aguarde a operação em andamento ou volte ao app.")
            return
        }
        pause.set(false)
        mutable.value = CloudWorkState(origin, stage, plan = plan, sync = sync, cross = cross)
        scope.launch {
            try {
                execute()
            } catch (error: CancellationException) {
                throw error
            } catch (error: IOException) {
                mutable.update { it.copy(notice = error.message ?: "A operação foi interrompida.") }
            } catch (_: Exception) {
                mutable.update { it.copy(notice = "Não foi possível concluir a operação.") }
            } finally {
                mutable.update { it.copy(stage = null) }
                LibraryWork.finish(operation)
            }
        }
    }

    fun pause() { pause.set(true) }
}
