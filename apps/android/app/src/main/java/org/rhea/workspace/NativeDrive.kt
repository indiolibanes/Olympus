package org.rhea.workspace

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.IOException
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
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal data class DriveItem(val id: String, val name: String, val mime: String, val version: String?, val size: Long?,
    val md5: String? = null, val modified: String = "", val preview: Boolean = false) {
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
)

internal class NativeDrive(context: Context, val workspace: AlphaWorkspace) {
    val access = NativeAccess(context, workspace)

    /** [kind] filters by type and [since] lists everything changed after a date, anywhere in the Drive. */
    suspend fun listing(folder: String = "root", search: String = "", view: String = "", page: String = "",
        kind: String = "", since: String = "", order: String = ""): DriveListing {
        val query = Uri.Builder().appendQueryParameter("list", "1").appendQueryParameter("folder", folder)
            .appendQueryParameter("search", search).appendQueryParameter("page", page)
            .appendQueryParameter("view", view).apply {
                if (kind.isNotEmpty()) appendQueryParameter("kind", kind)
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

    private fun item(value: JSONObject) = DriveItem(value.getString("id"), value.getString("name"),
        value.getString("mimeType"), value.optString("version").takeUnless { it == "null" || it.isBlank() },
        if (value.isNull("size")) null else value.optLong("size", -1).takeIf { it >= 0 },
        value.optString("md5").takeIf { it.length == 32 },
        value.optString("modifiedAt").takeUnless { it == "null" }.orEmpty(), value.optBoolean("preview"))
}

internal object CloudLibraryWork {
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

    private suspend fun everything(drive: NativeDrive, account: String?, folder: String = "root", search: String = ""): DriveListing {
        val files = mutableListOf<DriveItem>()
        val pages = mutableSetOf<String>()
        var page = ""
        var expected = account
        var checked: DriveListing
        do {
            if (pause.get()) throw IOException("Comparação pausada.")
            if (!pages.add(page)) throw IOException("O Drive repetiu uma página.")
            checked = drive.listing(folder, search, page = page)
            if (!checked.connected) throw IOException("Reconecte sua conta Google.")
            if (expected != null && expected != checked.account) throw IOException("A conta mudou durante a leitura.")
            expected = checked.account
            files += checked.files
            page = checked.next
        } while (page.isNotEmpty())
        return checked.copy(files = files)
    }

    private fun child(listing: DriveListing, name: String): DriveItem? =
        listing.files.filter { it.folder && it.name.equals(name, ignoreCase = true) }.singleOrNull()

    /** The single Illusts/Shaft folder of this account, as organized by the RHEA. */
    private suspend fun shaftFolder(drive: NativeDrive): Pair<String, DriveListing> {
        val roots = everything(drive, null, search = "Illusts")
        val found = roots.files.filter { it.folder && it.name.equals("Illusts", ignoreCase = true) }.mapNotNull { root ->
            child(everything(drive, roots.account, root.id), "Shaft")
        }.map { everything(drive, roots.account, it.id) }.filter { child(it, "Illusts") != null }
        val shaft = found.singleOrNull()
            ?: throw IOException(if (found.isEmpty()) "Não encontrei Illusts/Shaft/Illusts no Drive."
                else "Há mais de uma pasta Illusts/Shaft/Illusts no Drive.")
        return roots.account to shaft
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

    fun compare(context: Context, drive: NativeDrive) {
        val app = context.applicationContext
        run(app, drive, ShaftStage.CHECKING) {
            mutable.update { it.copy(progress = "Lendo a biblioteca do celular") }
            val storage = localStorage(app)
            val local = storage.organized()
            if (local.isEmpty()) throw IOException("Não há imagens em pastas de artista. Organize e mova antes de comparar.")
            val (account, shaft) = shaftFolder(drive)
            val remote = mutableMapOf<Pair<Boolean, String?>, List<RemoteImage>>()
            val branches = mutableMapOf<Boolean, Branch>()
            for (key in local.map(::syncKey).distinct()) {
                val (animation, artist) = key
                val name = if (animation) "Ugoira" else "Illusts"
                val branch = branches[animation] ?: branch(drive, account,
                    child(shaft, name) ?: throw IOException("Não encontrei Illusts/Shaft/$name no Drive."))
                    .also { branches[animation] = it }
                mutable.update { it.copy(progress = "Comparando ${remote.size + 1} artistas") }
                remote[key] = branch.loose.map { RemoteImage(branch.root.id, it) } +
                    branch.artists[artist].orEmpty().flatMap { folder ->
                        everything(drive, account, folder.id).files.filter { !it.folder }
                            .map { RemoteImage(folder.id, it) }
                    }
            }
            val plan = withContext(Dispatchers.IO) {
                planDriveSync(account, local, remote) { file ->
                    if (pause.get()) throw IOException("Comparação pausada.")
                    runCatching { storage.open(file.id)?.use(::contentHash) }.getOrNull()
                }
            }
            mutable.update { it.copy(sync = plan) }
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
                        val branch = branches[animation] ?: branch(drive, account,
                            child(shaft, if (animation) "Ugoira" else "Illusts")
                                ?: throw IOException("A pasta de destino não está mais no Drive."))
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
        sync: SyncPlan? = null, execute: suspend () -> Unit) {
        if (mutable.value.stage != null) return
        val origin = drive.workspace.connectionKey
        val operation = LibraryWork.start(context, "Organizar biblioteca · Drive", NativeDriveActivity::class.java) {
            pause.set(true)
        }
        if (operation == null) {
            mutable.value = CloudWorkState(origin, plan = plan, sync = sync, notice = "Aguarde a operação em andamento ou volte ao app.")
            return
        }
        pause.set(false)
        mutable.value = CloudWorkState(origin, stage, plan = plan, sync = sync)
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
