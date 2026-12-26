package org.rhea.workspace

import android.app.AlertDialog
import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.text.TextUtils
import android.text.format.DateFormat
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import java.util.Date
import kotlinx.coroutines.launch

/** The Olympus cloud as a local file manager: folders, files, search, upload and download. */
class CloudActivity : ModuleScreen() {
    private var cloud: TelegramCloud? = null
    private var folders: TelegramCloud.Folders? = null
    private var folder: TelegramCloud.Folder? = null
    private var files = emptyList<TelegramCloud.CloudFile>()
    private var next: Long? = null
    private var search = ""
    private var pendingFile: TelegramCloud.CloudFile? = null
    private var uploadedSeen = 0
    private lateinit var transfer: LinearLayout
    private lateinit var content: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.CLOUD, "Nuvem", "Seus arquivos, no módulo próprio do Olympus")
        cloud = access?.let(::TelegramCloud)
        savedInstanceState?.getLong("folder", 0L)?.takeIf { it != 0L }?.let {
            folder = TelegramCloud.Folder(it, savedInstanceState.getString("title").orEmpty())
        }
        savedInstanceState?.getLong("pending", 0L)?.takeIf { it != 0L }?.let {
            pendingFile = TelegramCloud.CloudFile(it, folder?.id ?: 0L, savedInstanceState.getString("pending-name").orEmpty(),
                savedInstanceState.getLong("pending-size"), "", "", 0L)
        }
        transfer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(transfer, 10)
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
        uploadedSeen = CloudTransfers.state.value.uploaded
        scope.launch { CloudTransfers.state.collect { renderTransfer(it) } }
    }

    override fun onResume() {
        super.onResume()
        if (folders == null && !busy) load()
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putLong("folder", folder?.id ?: 0L)
        out.putString("title", folder?.title)
        out.putLong("pending", pendingFile?.id ?: 0L)
        out.putString("pending-name", pendingFile?.name)
        out.putLong("pending-size", pendingFile?.size ?: 0L)
    }

    private fun load() = work("Abrindo a Nuvem…") {
        val api = cloud ?: return@work
        try {
            folders = api.folders()
        } catch (error: NativeApiError) {
            if (error.state == "disconnected") renderDisconnected()
            throw error
        }
        val open = folder
        if (open != null) openFolder(open) else renderFolders()
    }

    private fun renderDisconnected() {
        content.removeAllViews()
        content.alphaAdd(alphaButton("Conectar o Telegram", primary = true) {
            workspace?.let { openWorkspacePage(it, AlphaDestination.TELEGRAM) }
        })
        content.alphaAdd(alphaButton("Já conectei") { load() }, 8)
    }

    private fun renderFolders() {
        val list = folders ?: return
        content.removeAllViews()
        val chips = mutableListOf<View>(alphaChip("↻", false) { load() }.apply { contentDescription = "Atualizar" })
        if (list.writable) chips.add(0, alphaChip("＋ Nova pasta", true, ::newFolder))
        content.alphaAdd(alphaChips(chips))
        if (list.folders.isEmpty()) {
            content.alphaAdd(empty("Nenhuma pasta na Nuvem ainda."), 14)
            return
        }
        val cards = mutableListOf<View>()
        val columns = if (resources.configuration.fontScale > 1.2f) 1 else 2
        for (group in list.folders.chunked(columns)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (item in group) {
                val card = alphaPanel(14).apply {
                    background = alphaRipple(alphaSkin().card, AlphaShape.SURFACE, alphaSkin().rule)
                    minimumHeight = alphaDp(104)
                    isFocusable = true
                    contentDescription = "Pasta ${item.title}"
                    accessibilityDelegate = alphaButtonAccessibility
                    setOnClickListener { enter(item) }
                    addView(ImageView(this@CloudActivity).apply {
                        setImageResource(R.drawable.ic_folder)
                        setColorFilter(alphaSkin().accent)
                    }, LinearLayout.LayoutParams(alphaDp(36), alphaDp(36)))
                    alphaAdd(alphaText(item.title, 15, weight = true).apply {
                        maxLines = 2
                        ellipsize = TextUtils.TruncateAt.END
                    }, 8)
                }
                cards += card
                // A row with an empty place beside it must wrap: matching the parent there measures the card at zero height.
                row.addView(card, LinearLayout.LayoutParams(0, if (group.size == columns) -1 else -2, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(10)
                })
            }
            repeat(columns - group.size) {
                row.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f).apply { marginStart = alphaDp(10) })
            }
            content.alphaAdd(row, 10)
        }
        alphaCascade(cards)
    }

    private fun empty(text: String) = alphaPanel(22).apply {
        addView(alphaText(text, 14, alphaSkin().muted).apply { gravity = Gravity.CENTER })
    }

    private fun enter(item: TelegramCloud.Folder) {
        search = ""
        work("Abrindo ${item.title}…") { openFolder(item) }
    }

    private suspend fun openFolder(item: TelegramCloud.Folder) {
        val api = cloud ?: return
        val result = api.files(item.id, null, search)
        folder = item
        files = result.files
        next = result.next
        renderFiles(animate = true)
    }

    private fun leave() {
        folder = null
        files = emptyList()
        next = null
        search = ""
        say("")
        renderFolders()
    }

    @Deprecated("Back returns to the folder list before leaving the screen.")
    override fun onBackPressed() {
        if (folder != null && !busy) leave()
        else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    private fun renderFiles(animate: Boolean = false) {
        val open = folder ?: return
        content.removeAllViews()
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        bar.addView(alphaChip("‹", false, ::leave).apply { contentDescription = "Pastas"; minimumWidth = alphaDp(44) },
            LinearLayout.LayoutParams(-2, -2).apply { marginEnd = alphaDp(10) })
        bar.addView(alphaText(open.title, 19, weight = true).apply { alphaHeading() }, LinearLayout.LayoutParams(0, -2, 1f))
        content.alphaAdd(bar)
        val find = alphaField("Buscar nesta pasta").apply {
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setText(search)
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId != EditorInfo.IME_ACTION_SEARCH) return@setOnEditorActionListener false
                search = text.toString().trim().take(80)
                work("Buscando…", replace = true) { openFolder(open) }
                true
            }
        }
        content.alphaAdd(find, 10)
        if (folders?.writable == true) content.alphaAdd(alphaButton("＋ Enviar arquivo", primary = true, action = ::pickUpload), 10)
        if (files.isEmpty()) content.alphaAdd(empty(if (search.isEmpty()) "Pasta vazia." else "Nada encontrado."), 12)
        val rows = mutableListOf<View>()
        for (file in files) {
            val row = alphaPanel(12).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = alphaRipple(alphaSkin().card, AlphaShape.CONTROL)
                isFocusable = true
                accessibilityDelegate = alphaButtonAccessibility
                setOnClickListener { details(file) }
            }
            row.addView(alphaText(file.name.substringAfterLast('.', "").take(4).uppercase().ifEmpty { "•" }, 11,
                alphaSkin().accent, weight = true).apply {
                gravity = Gravity.CENTER
                background = alphaBackground(alphaSkin().background, AlphaShape.TAG)
            }, LinearLayout.LayoutParams(alphaDp(44), alphaDp(44)).apply { marginEnd = alphaDp(12) })
            row.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(alphaText(file.name, 15).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.MIDDLE })
                addView(alphaText(describe(file), 12, alphaSkin().muted))
            }, LinearLayout.LayoutParams(0, -2, 1f))
            rows += row
            content.alphaAdd(row, 8)
        }
        if (next != null) content.alphaAdd(alphaButton("Carregar mais") {
            work("Carregando…") {
                val api = cloud ?: return@work
                val more = api.files(open.id, next, search)
                files = (files + more.files).distinctBy { it.id }
                next = more.next
                renderFiles()
            }
        }, 12)
        if (animate) alphaCascade(rows, 30L)
    }

    private fun describe(file: TelegramCloud.CloudFile): String {
        // Dates arrive in seconds; anything already in milliseconds is left as it is.
        val millis = if (file.date in 1..99_999_999_999L) file.date * 1000 else file.date
        return listOfNotNull(Formatter.formatShortFileSize(this, file.size),
            millis.takeIf { it > 0 }?.let { DateFormat.getDateFormat(this).format(Date(it)) }).joinToString(" · ")
    }

    private fun details(file: TelegramCloud.CloudFile) {
        val dialog = AlertDialog.Builder(this).setTitle(file.name).setMessage(describe(file))
            .setNegativeButton("Fechar", null)
            .setPositiveButton("Salvar no aparelho") { _, _ -> pickDownload(file) }
        if (folders?.writable == true) dialog.setNeutralButton("Excluir") { _, _ ->
            AlertDialog.Builder(this).setTitle("Excluir “${file.name}”?")
                .setMessage("O arquivo será apagado da Nuvem. Não há lixeira.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Excluir") { _, _ ->
                    work("Excluindo…") {
                        cloud?.remove(file)
                        files = files.filterNot { it.id == file.id }
                        renderFiles()
                    }
                }.show()
        }
        dialog.show()
    }

    private fun newFolder() {
        val input = EditText(this).apply { hint = "Nome da pasta"; isSingleLine = true }
        AlertDialog.Builder(this).setTitle("Nova pasta").setView(input).setNegativeButton("Cancelar", null)
            .setPositiveButton("Criar") { _, _ ->
                val name = input.text.toString().trim()
                if (name.isNotEmpty()) work("Criando a pasta…") {
                    cloud?.newFolder(name)
                    folders = cloud?.folders()
                    renderFolders()
                }
            }.show()
    }

    @Suppress("DEPRECATION")
    private fun pickUpload() {
        offerLibraryNotifications()
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }, UPLOAD)
    }

    @Suppress("DEPRECATION")
    private fun pickDownload(file: TelegramCloud.CloudFile) {
        offerLibraryNotifications()
        pendingFile = file
        startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = file.mime.ifEmpty { "application/octet-stream" }
            putExtra(Intent.EXTRA_TITLE, cleanDocumentName(file.name))
        }, DOWNLOAD)
    }

    @Deprecated("Result from the system document picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" } ?: return
        val api = cloud ?: return
        if (requestCode == UPLOAD) folder?.let {
            CloudTransfers.upload(this, api, it.id, uri, folders?.uploadMaxBytes ?: 0L)
        }
        if (requestCode == DOWNLOAD) pendingFile?.let { CloudTransfers.download(this, api, it, uri) }
        pendingFile = null
    }

    private fun renderTransfer(state: CloudTransfers.State) {
        transfer.removeAllViews()
        if (state.running) {
            val panel = alphaPanel(14)
            panel.addView(alphaText(state.label, 14, weight = true))
            panel.alphaAdd(ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = 1000
                isIndeterminate = state.total <= 0
                if (state.total > 0) progress = (state.done * 1000 / state.total).toInt()
                progressTintList = ColorStateList.valueOf(alphaSkin().accent)
                indeterminateTintList = ColorStateList.valueOf(alphaSkin().accent)
            }, 8)
            if (state.total > 0) panel.alphaAdd(alphaText(Formatter.formatShortFileSize(this, state.done) + " de " +
                Formatter.formatShortFileSize(this, state.total), 12, alphaSkin().muted), 4)
            panel.alphaAdd(alphaButton("Cancelar") { CloudTransfers.cancel() }, 8)
            transfer.alphaAdd(panel)
        } else if (state.notice.isNotEmpty()) {
            transfer.alphaAdd(alphaText(state.notice, 14, alphaSkin().accent))
        }
        if (state.uploaded != uploadedSeen) {
            uploadedSeen = state.uploaded
            folder?.let { open -> work("Atualizando…") { openFolder(open) } }
        }
    }

    private companion object {
        const val UPLOAD = 401
        const val DOWNLOAD = 402
    }
}
