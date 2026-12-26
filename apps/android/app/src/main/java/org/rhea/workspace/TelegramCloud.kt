package org.rhea.workspace

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** The Olympus cloud (folders and files kept in a private Telegram group), through the same endpoint as the web. */
internal class TelegramCloud(private val access: NativeAccess) {
    class Folder(val id: Long, val title: String)
    class Folders(val folders: List<Folder>, val writable: Boolean, val uploadMaxBytes: Long)
    class CloudFile(val id: Long, val folder: Long, val name: String, val size: Long, val mime: String, val kind: String,
        val date: Long)
    class Files(val files: List<CloudFile>, val next: Long?)

    suspend fun folders(): Folders {
        val data = get("folders")
        return Folders(data.objects("folders").map { Folder(it.getLong("id"), it.optString("title")) },
            !data.optBoolean("readOnly") && !data.optBoolean("viewOnly"), data.optLong("uploadMaxBytes"))
    }

    suspend fun files(folder: Long, before: Long?, search: String): Files {
        val query = buildString {
            append("&folder=").append(folder)
            if (before != null) append("&before=").append(before)
            if (search.isNotEmpty()) append("&q=").append(Uri.encode(search))
        }
        val data = get("files", query)
        return Files(data.objects("files").map(::file), if (data.isNull("next")) null else data.getLong("next"))
    }

    private fun file(value: JSONObject) = CloudFile(value.getLong("id"), value.getLong("folder"),
        value.optString("name").ifEmpty { "arquivo" }, value.optLong("size"), value.optString("mime"),
        value.optString("kind"), value.optLong("date"))

    /** The letters of the organized library. */
    suspend fun organizedTopics(): List<Folder> {
        val source = get("catalog", "&role=organized").objects("sources").firstOrNull()
        if (source == null || source.optString("status") in listOf("unavailable", "blocked")) {
            throw NativeApiError(409, "O acervo organizado está indisponível no momento.")
        }
        return source.objects("topics").map { Folder(it.getLong("id"), it.optString("title")) }
    }

    suspend fun series(folder: Long, fresh: Boolean): JSONObject =
        get("series", "&folder=$folder" + if (fresh) "&fresh=1" else "")

    suspend fun seriesFiles(folder: Long, id: Long, after: Int): JSONObject =
        get("series", "&folder=$folder&id=$id" + if (after > 0) "&after=$after" else "")

    suspend fun newFolder(name: String) { post("newfolder", JSONObject().put("name", name)) }

    suspend fun remove(file: CloudFile) {
        post("remove", JSONObject().put("id", file.id).put("folder", file.folder).put("confirm", true))
    }

    suspend fun chunk(id: Long, offset: Long): Pair<ByteArray, Long> = retried {
        val response = access.bytes("/api/rhea/telegram-cloud?op=download&id=$id&offset=$offset&length=$CHUNK", limit = CHUNK)
        // Without the size header the answer is a state report, not a slice of the file.
        val size = response.header("X-Cloud-Size")?.toLongOrNull()
            ?: throw failure(JSONObject(String(response.bytes, Charsets.UTF_8)))
        response.bytes to size
    }

    suspend fun uploadStart(name: String, size: Long, mime: String, folder: Long): Any =
        post("uploadstart", JSONObject().put("name", name).put("size", size).put("mime", mime).put("folder", folder))
            .getJSONObject("upload").get("id")

    suspend fun uploadPart(upload: Any, index: Int, bytes: ByteArray) {
        retried { check(access.post("/api/rhea/telegram-cloud?op=uploadpart&id=${Uri.encode(upload.toString())}&index=$index", bytes)) }
    }

    suspend fun uploadFinish(upload: Any) { post("uploadfinish", JSONObject().put("id", upload)) }

    suspend fun uploadCancel(upload: Any) { post("uploadcancel", JSONObject().put("id", upload)) }

    private suspend fun get(operation: String, query: String = ""): JSONObject =
        retried { check(access.request("/api/rhea/telegram-cloud?op=$operation$query")) }

    private suspend fun post(operation: String, data: JSONObject): JSONObject =
        retried { check(access.request("/api/rhea/telegram-cloud?op=$operation", data)) }

    private fun check(data: JSONObject): JSONObject {
        if (!data.optString("state").startsWith("cloud_")) throw failure(data)
        return data
    }

    private fun failure(data: JSONObject): NativeApiError {
        val state = data.optString("state")
        return NativeApiError(if (state == "access_required") 401 else 409, message(state), state, data.optInt("retryAfter"))
    }

    /** One call at a time, waiting when the connector is busy or Telegram asks for a pause. */
    private suspend fun <T> retried(call: suspend () -> T): T = gate.withLock {
        var attempt = 0
        while (true) {
            try {
                return@withLock call()
            } catch (error: NativeApiError) {
                val wait = when {
                    error.state == "busy" && attempt < 8 -> 500L
                    error.state == "rate_limited" && attempt < 3 -> error.retryAfter.coerceIn(3, 60) * 1000L
                    error.state.isNotEmpty() -> throw NativeApiError(error.status, message(error.state), error.state)
                    else -> throw error
                }
                attempt++
                delay(wait)
            }
        }
        @Suppress("UNREACHABLE_CODE")
        error("unreachable")
    }

    companion object {
        const val CHUNK = 2 * 1024 * 1024
        const val PART = 512 * 1024
        const val PARTS_PER_REQUEST = 4
        private val gate = Mutex()

        fun message(state: String): String = when (state) {
            "unconfigured" -> "A Nuvem ainda não foi configurada neste workspace."
            "disconnected" -> "O Telegram não está conectado. Conecte-o uma vez para usar a Nuvem."
            "cloud_disabled" -> "O conector ainda não conhece o grupo da Nuvem."
            "cloud_unavailable" -> "O grupo da Nuvem não está acessível por esta conta."
            "cloud_forbidden" -> "Esta conta não tem permissão para essa ação na Nuvem."
            "cloud_not_found" -> "Esse item não existe mais."
            "cloud_changed" -> "O envio foi interrompido no servidor. Envie o arquivo novamente."
            "cloud_too_large" -> "O arquivo ultrapassa o limite de envio da conta."
            "account_mismatch" -> "A conta conectada não é a dona da Nuvem."
            "access_required" -> "Sua sessão expirou. Entre no workspace novamente."
            "busy" -> "A Nuvem está ocupada com outra operação. Tente em instantes."
            "rate_limited" -> "O Telegram pediu uma pausa. Tente mais tarde."
            else -> "Não foi possível falar com a Nuvem agora."
        }
    }
}

/** Uploads and downloads keep running, with a notification, when the screen is left. */
internal object CloudTransfers {
    data class State(val running: Boolean = false, val label: String = "", val done: Long = 0, val total: Long = 0,
        val notice: String = "", val uploaded: Int = 0)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val mutable = MutableStateFlow(State())
    val state = mutable.asStateFlow()
    private var job: Job? = null

    fun cancel() { job?.cancel() }

    private fun start(context: Context, label: String, work: suspend () -> String) {
        if (mutable.value.running) return
        val operation = LibraryWork.start(context, "Nuvem · $label", CloudActivity::class.java, ::cancel)
        if (operation == null) {
            mutable.update { it.copy(notice = "Aguarde a operação em andamento.") }
            return
        }
        mutable.update { State(running = true, label = label, uploaded = it.uploaded) }
        job = scope.launch {
            var notice = "Operação cancelada."
            try {
                notice = work()
            } catch (error: CancellationException) {
                throw error
            } catch (error: IOException) {
                notice = error.message ?: "A transferência foi interrompida."
            } catch (_: Exception) {
                notice = "Não foi possível concluir a transferência."
            } finally {
                mutable.update { it.copy(running = false, notice = notice) }
                LibraryWork.finish(operation)
            }
        }
    }

    fun upload(context: Context, cloud: TelegramCloud, folder: Long, source: Uri, limit: Long) {
        val app = context.applicationContext
        val resolver = app.contentResolver
        var name = "arquivo"
        var size = -1L
        resolver.query(source, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            if (it.moveToFirst()) {
                name = it.getString(0) ?: name
                if (!it.isNull(1)) size = it.getLong(1)
            }
        }
        val mime = resolver.getType(source) ?: "application/octet-stream"
        start(context, name) {
            if (size <= 0) return@start "Não foi possível ler o tamanho do arquivo."
            if (limit > 0 && size > limit) return@start TelegramCloud.message("cloud_too_large")
            val upload = cloud.uploadStart(name, size, mime, folder)
            var finished = false
            try {
                withContext(Dispatchers.IO) {
                    resolver.openInputStream(source)?.use { input ->
                        val buffer = ByteArray(TelegramCloud.PART * TelegramCloud.PARTS_PER_REQUEST)
                        var sent = 0L
                        var index = 0
                        while (sent < size) {
                            ensureActive()
                            var filled = 0
                            val wanted = minOf(buffer.size.toLong(), size - sent).toInt()
                            while (filled < wanted) {
                                val count = input.read(buffer, filled, wanted - filled)
                                if (count < 0) throw IOException("O arquivo mudou durante o envio.")
                                filled += count
                            }
                            cloud.uploadPart(upload, index, buffer.copyOf(filled))
                            index += (filled + TelegramCloud.PART - 1) / TelegramCloud.PART
                            sent += filled
                            mutable.update { it.copy(done = sent, total = size) }
                        }
                    } ?: throw IOException("Não foi possível abrir o arquivo.")
                }
                cloud.uploadFinish(upload)
                finished = true
            } finally {
                if (!finished) withContext(NonCancellable) { runCatching { cloud.uploadCancel(upload) } }
            }
            mutable.update { it.copy(uploaded = it.uploaded + 1) }
            "“$name” enviado para a Nuvem."
        }
    }

    fun download(context: Context, cloud: TelegramCloud, file: TelegramCloud.CloudFile, destination: Uri) {
        val app = context.applicationContext
        start(context, file.name) {
            var complete = false
            try {
                withContext(Dispatchers.IO) {
                    app.contentResolver.openOutputStream(destination, "wt")?.use { output ->
                        var position = 0L
                        var total = file.size
                        while (position < total) {
                            ensureActive()
                            val (bytes, size) = cloud.chunk(file.id, position)
                            total = size
                            if (bytes.isEmpty()) throw IOException("A Nuvem devolveu um trecho vazio.")
                            output.write(bytes)
                            position += bytes.size
                            mutable.update { it.copy(done = position, total = total) }
                        }
                    } ?: throw IOException("Não foi possível gravar no local escolhido.")
                }
                complete = true
            } finally {
                // A partial copy would look like the real file.
                if (!complete) withContext(NonCancellable + Dispatchers.IO) {
                    runCatching { DocumentsContract.deleteDocument(app.contentResolver, destination) }
                }
            }
            "“${file.name}” salvo no local escolhido."
        }
    }
}
