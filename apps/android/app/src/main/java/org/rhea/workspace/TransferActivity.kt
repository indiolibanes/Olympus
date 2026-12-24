package org.rhea.workspace

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.text.format.Formatter
import android.view.WindowManager
import android.widget.LinearLayout
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Quick hand-off between devices, the native twin of the web "Transferir" tab: plain files in
 * Olympus/Transferências on the account's Drive, outside the encrypted Arca.
 */
class TransferActivity : ModuleScreen() {
    private class Sent(val id: String, val name: String, val size: Long?)

    private var account = ""
    private var folder = ""
    private var files = emptyList<Sent>()
    private var pending: Sent? = null
    private var confirming = ""
    private lateinit var content: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.ARCA, "Transferir", "De um aparelho para outro, pelo seu Drive")
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
        render()
        load()
    }

    private fun headers(vararg extra: Pair<String, String>) = mapOf("X-Rhea-Account" to account, *extra)

    private suspend fun api() = requireNotNull(access)

    private fun load() = work("Abrindo as transferências…") { refresh() }

    private suspend fun refresh() {
        val arca = JSONObject(String(api().bytes("/api/rhea/arca", limit = 4 * 1024 * 1024).bytes, Charsets.UTF_8))
        if (!arca.optBoolean("connected")) throw IOException("Conecte a conta Google ao Olympus primeiro.")
        account = arca.optString("account")
        if (folder.isEmpty()) folder = find()
        val query = Uri.Builder().appendQueryParameter("id", folder).appendQueryParameter("sort", "createdTime")
            .appendQueryParameter("kind", "file").build().encodedQuery
        files = api().request("/api/rhea/files?$query", extras = headers()).objects("files")
            .map { Sent(it.getString("id"), it.getString("name"), if (it.isNull("size")) null else it.optLong("size")) }
        render()
    }

    private suspend fun find(): String {
        val root = api().request("/api/rhea/bootstrap", JSONObject(), headers()).getString("folderId")
        val query = Uri.Builder().appendQueryParameter("id", root).appendQueryParameter("q", FOLDER)
            .appendQueryParameter("kind", "folder").build().encodedQuery
        val found = api().request("/api/rhea/files?$query", extras = headers()).objects("files")
            .firstOrNull { it.optString("name") == FOLDER }
        return found?.getString("id") ?: api().request("/api/rhea/folder",
            JSONObject().put("parent", root).put("name", FOLDER), headers()).getJSONObject("file").getString("id")
    }

    private fun render() {
        content.removeAllViews()
        content.alphaAdd(alphaText("Sem criptografia. Os arquivos vão para a pasta Olympus/$FOLDER do seu Drive. " +
            "Para senhas e chaves, use os blocos da Arca.", 14, alphaSkin().muted))
        content.alphaAdd(alphaButton("Enviar arquivo (até 100 MB)", primary = true, action = ::pickFile), 12)
        content.alphaAdd(alphaButton("Atualizar lista") { load() }, 8)
        for (file in files) {
            content.alphaAdd(alphaPanel(14).apply {
                addView(alphaText(file.name, 15, weight = true))
                file.size?.let { addView(alphaText(Formatter.formatShortFileSize(this@TransferActivity, it), 14, alphaSkin().muted)) }
                alphaAdd(alphaButton("Baixar", primary = true) { pickSave(file) }, 8)
                alphaAdd(alphaButton(if (confirming == file.id) "Confirmar exclusão" else "Apagar") { remove(file) }, 8)
            }, 10)
        }
        if (files.isEmpty()) content.alphaAdd(alphaText("Nada para transferir.", 14, alphaSkin().muted), 14)
    }

    @Suppress("DEPRECATION")
    private fun pickFile() {
        if (busy) return
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }, ADD)
    }

    @Suppress("DEPRECATION")
    private fun pickSave(file: Sent) {
        if (busy) return
        pending = file
        startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/octet-stream"
            putExtra(Intent.EXTRA_TITLE, cleanDocumentName(file.name))
        }, SAVE)
    }

    @Deprecated("Result from the system document picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" } ?: return
        if (requestCode == ADD) upload(uri)
        if (requestCode == SAVE) pending?.let { download(it, uri) }
    }

    /** Keeps the screen on while bytes are moving, so the phone does not drop the connection. */
    private suspend fun awake(block: suspend () -> Unit) {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        try {
            block()
        } finally {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun upload(source: Uri) = work("Preparando o envio…") {
        val picked = withContext(Dispatchers.IO) {
            contentResolver.query(source, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { if (it.moveToFirst() && !it.isNull(1)) it.getString(0) to it.getLong(1) else null }
        }
        val (name, size) = picked ?: throw IOException("O provedor não informou o tamanho do arquivo.")
        when {
            size <= 0 -> say("O arquivo está vazio.")
            size > MAX_BYTES -> say("Cada arquivo pode ter até 100 MB.")
            else -> awake {
                if (account.isEmpty() || folder.isEmpty()) refresh()
                val mime = contentResolver.getType(source) ?: "application/octet-stream"
                val reservation = api().request("/api/rhea/reserve", JSONObject().put("parent", folder)
                    .put("name", name).put("size", size).put("mimeType", mime), headers()).getString("reservation")
                val start = api().request("/api/rhea/start", JSONObject().put("keepBoth", true),
                    headers("X-Rhea-Reservation" to reservation))
                if (!start.has("file")) {
                    val input = contentResolver.openInputStream(source)
                        ?: throw IOException("Não foi possível ler o arquivo.")
                    input.use { send(it, name, size, start.getString("ticket"), start.getInt("chunkSize")) }
                }
                refresh()
                say("Arquivo enviado. Abra Transferir no outro aparelho para baixar.")
            }
        }
    }

    private suspend fun send(input: InputStream, name: String, size: Long, ticket: String, chunk: Int) {
        if (chunk !in 262_144..8_388_608 || chunk % 262_144 != 0) throw IOException("Tamanho de trecho inválido.")
        var offset = 0L
        while (offset < size) {
            val count = minOf(chunk.toLong(), size - offset).toInt()
            val bytes = withContext(Dispatchers.IO) {
                val buffer = ByteArray(count)
                var filled = 0
                while (filled < count) {
                    val read = input.read(buffer, filled, count - filled)
                    if (read <= 0) throw IOException("O arquivo mudou durante a leitura.")
                    filled += read
                }
                buffer
            }
            val end = offset + count
            val result = retrying {
                api().uploadChunk("/api/rhea/chunk", bytes,
                    headers("X-Rhea-Upload" to ticket, "Content-Range" to "bytes $offset-${end - 1}/$size"))
            }
            if (!result.has("file") && result.optLong("offset", -1) != end)
                throw IOException("O Drive retornou um progresso inesperado.")
            offset = end
            say("Enviando $name · ${100 * offset / size}%")
        }
    }

    /** The same range can be sent again, so a dropped connection costs one piece, not the file. */
    private suspend fun retrying(call: suspend () -> JSONObject): JSONObject {
        repeat(2) {
            try {
                return call()
            } catch (error: NativeApiError) {
                if (error.status < 500) throw error
            } catch (_: IOException) {
            }
        }
        return call()
    }

    private fun download(file: Sent, destination: Uri) = work("Baixando…") {
        awake {
            val query = Uri.Builder().appendQueryParameter("id", file.id).build().encodedQuery
            try {
                api().download("/api/rhea/download?$query", account) { input ->
                    val output = contentResolver.openOutputStream(destination, "wt")
                        ?: throw IOException("O local escolhido não está disponível.")
                    output.use {
                        val buffer = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            scope.coroutineContext.ensureActive()
                            val count = input.read(buffer)
                            if (count < 0) break
                            it.write(buffer, 0, count)
                            total += count
                        }
                        if (file.size != null && file.size != total) throw IOException("O tamanho do download não confere.")
                    }
                }
            } catch (error: Exception) {
                // A half-written copy would look like the file.
                withContext(kotlinx.coroutines.NonCancellable + Dispatchers.IO) {
                    runCatching { DocumentsContract.deleteDocument(contentResolver, destination) }
                }
                throw error
            }
            say("Arquivo salvo no local escolhido.")
        }
    }

    private fun remove(file: Sent) {
        if (busy) return
        if (confirming != file.id) {
            confirming = file.id
            render()
            return
        }
        confirming = ""
        work("Apagando…") {
            api().request("/api/rhea/trash", JSONObject().put("id", file.id).put("confirmed", true), headers())
            refresh()
            say("O arquivo foi para a lixeira do Google Drive.")
        }
    }

    private companion object {
        const val FOLDER = "Transferências"
        const val MAX_BYTES = 100L * 1024 * 1024
        const val ADD = 401
        const val SAVE = 402
    }
}
