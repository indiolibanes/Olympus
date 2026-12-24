package org.rhea.workspace

import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Íris on the phone: read a gallery, choose illustrations, keep them on the device or in the Drive. */
class IrisActivity : ModuleScreen() {
    private var source: IrisSource? = null
    private var drive: NativeDrive? = null
    private var url = ""
    private var label = ""
    private var items = emptyList<IrisItem>()
    private var next: Any? = null
    private var omitted = 0
    private var canFavorite = false
    private val selected = linkedSetOf<String>()
    private var hideAdult = true
    private var hideAi = false
    private var deleted = false
    private var awaitingSave = emptyList<IrisItem>()
    private var finishedSeen = 0
    private val tiles = mutableMapOf<String, Pair<View, TextView>>()
    private val thumbnails = mutableListOf<Job>()
    private lateinit var field: EditText
    private lateinit var options: LinearLayout
    private lateinit var transfer: LinearLayout
    private lateinit var results: LinearLayout
    private lateinit var actions: LinearLayout

    private val preferences get() = getSharedPreferences("iris", Context.MODE_PRIVATE)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.IRIS, "Íris", "Ilustrações de Danbooru, Pixiv e portfólios")
        source = access?.let(::IrisSource)
        drive = workspace?.let { NativeDrive(applicationContext, it) }
        hideAdult = preferences.getBoolean("hide-adult", true)
        hideAi = preferences.getBoolean("hide-ai", false)

        body.alphaAdd(alphaChips(listOf(
            alphaChip("Biblioteca local", false) {
                startActivity(Intent(this, ShaftMigrationActivity::class.java).putExtra("iris-theme", true))
            },
            alphaChip("Listas e ZIP na web", false) {
                workspace?.let { openWorkspacePage(it, AlphaDestination.IRIS) }
            },
            alphaChip("Pacotes de wallpapers", false) {
                workspace?.let { openWorkspacePage(it, AlphaDestination.IRIS_WALLPAPERS) }
            },
        )), 14)
        field = alphaField("Endereço do perfil, post ou busca").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId != EditorInfo.IME_ACTION_GO) return@setOnEditorActionListener false
                analyze()
                true
            }
        }
        body.alphaAdd(field, 14)
        options = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(options, 8)
        renderOptions()
        body.alphaAdd(alphaButton("Analisar", primary = true, action = ::analyze), 10)
        transfer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(transfer, 10)
        actions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(actions, 4)
        results = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(results, 4)

        url = savedInstanceState?.getString("url").orEmpty()
        field.setText(url)
        if (savedInstanceState == null) receive(intent)
        finishedSeen = IrisTransfers.state.value.finished
        scope.launch { IrisTransfers.state.collect { renderTransfer(it) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receive(intent)
    }

    /** A link shared from another app only fills the field; reading it still takes a tap. */
    private fun receive(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND) return
        val shared = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val link = Regex("https://\\S{1,2000}").find(shared)?.value ?: return
        field.setText(link)
        say("Endereço recebido. Toque em Analisar.")
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putString("url", field.text.toString())
    }

    private fun renderOptions() {
        options.removeAllViews()
        val paste = alphaChip("Colar", false) {
            val text = getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }
                ?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
            if (text.isEmpty()) say("A área de transferência está vazia.") else field.setText(text)
        }
        options.alphaAdd(alphaChips(listOf(
            paste,
            alphaChip("Ocultar +18", hideAdult) {
                hideAdult = !hideAdult
                preferences.edit().putBoolean("hide-adult", hideAdult).apply()
                renderOptions()
            },
            alphaChip("Ocultar IA", hideAi) {
                hideAi = !hideAi
                preferences.edit().putBoolean("hide-ai", hideAi).apply()
                renderOptions()
            },
            alphaChip("Incluir excluídos", deleted) {
                deleted = !deleted
                renderOptions()
            },
        )))
    }

    private fun analyze() {
        val address = field.text.toString().trim()
        if (!address.startsWith("https://")) {
            say("Cole um endereço que comece com https://.")
            return
        }
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            .hideSoftInputFromWindow(field.windowToken, 0)
        work("Lendo a fonte…", replace = true) { read(address, null) }
    }

    private suspend fun read(address: String, before: Any?) {
        val api = source ?: return
        val page = api.scan(address, before, hideAdult, hideAi, deleted)
        if (before == null) {
            url = address
            selected.clear()
            items = page.items
            omitted = page.omitted
        } else {
            items = (items + page.items).distinctBy { it.historyKey }
            omitted += page.omitted
        }
        label = page.label
        next = page.next
        canFavorite = page.canFavorite
        renderResults(animate = before == null)
    }

    private fun renderResults(animate: Boolean) {
        thumbnails.forEach(Job::cancel)
        thumbnails.clear()
        tiles.clear()
        results.removeAllViews()
        renderActions()
        if (url.isEmpty()) return
        results.alphaAdd(alphaText(label, 19, weight = true).apply { alphaHeading() }, 8)
        results.alphaAdd(alphaText(images(items.size) + if (omitted > 0) " · $omitted fora pelos filtros ou pela fonte" else "",
            13, alphaSkin().muted), 2)
        val columns = (resources.configuration.screenWidthDp / 130).coerceIn(2, 6)
        val views = mutableListOf<View>()
        for (group in items.chunked(columns)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (item in group) {
                val tile = tile(item)
                views += tile
                row.addView(tile, LinearLayout.LayoutParams(0, -2, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(8)
                })
            }
            repeat(columns - group.size) {
                row.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f).apply { marginStart = alphaDp(8) })
            }
            results.alphaAdd(row, 10)
        }
        next?.let { marker ->
            results.alphaAdd(alphaButton("Carregar mais") { work("Lendo mais…") { read(url, marker) } }, 14)
        }
        if (animate) alphaCascade(views.take(12), 35L)
    }

    private fun tile(item: IrisItem): View {
        val side = alphaDp(132)
        val image = object : ImageView(this) {
            override fun onMeasure(width: Int, height: Int) = super.onMeasure(width, width)
        }.apply {
            background = alphaBackground(alphaSkin().card, AlphaShape.CONTROL)
            clipToOutline = true
            scaleType = ImageView.ScaleType.CENTER
            setImageResource(R.drawable.ic_folder)
            setColorFilter(alphaSkin().rule)
        }
        if (item.preview.startsWith("https://")) {
            thumbnails += scope.launch {
                runCatching { publicImage(item.preview) }.getOrNull()?.let { bytes ->
                    Thumbnails.decode(bytes, side)?.let {
                        image.clearColorFilter()
                        image.scaleType = ImageView.ScaleType.CENTER_CROP
                        image.setImageBitmap(it)
                    }
                }
            }
        }
        val check = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 14f
            setTextColor(alphaSkin().onAccent)
        }
        val info = alphaText("ⓘ", 18, alphaSkin().accent).apply {
            gravity = Gravity.CENTER
            background = alphaBackground(alphaSkin().background, AlphaShape.TAG)
            contentDescription = "Detalhes de ${item.label}"
            isFocusable = true
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener { details(item) }
        }
        val frame = FrameLayout(this).apply {
            addView(image, FrameLayout.LayoutParams(-1, -2))
            addView(check, FrameLayout.LayoutParams(alphaDp(26), alphaDp(26), Gravity.TOP or Gravity.START).apply {
                setMargins(alphaDp(6), alphaDp(6), 0, 0)
            })
            addView(info, FrameLayout.LayoutParams(alphaDp(40), alphaDp(40), Gravity.BOTTOM or Gravity.END))
        }
        val tile = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(frame)
            val marks = listOfNotNull("no aparelho".takeIf { IrisTransfers.saved(context, item) },
                "no Drive".takeIf { IrisTransfers.sent(context, item) })
            alphaAdd(alphaText(item.label, 12).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END }, 4)
            if (marks.isNotEmpty()) alphaAdd(alphaText("✓ " + marks.joinToString(" · "), 11, alphaSkin().accent))
            isFocusable = true
            setOnClickListener { toggle(item) }
        }
        tiles[item.historyKey] = tile to check
        paint(item)
        return tile
    }

    private fun toggle(item: IrisItem) {
        if (item.token.isEmpty()) {
            say("Este item não tem um original disponível.")
            return
        }
        if (!selected.remove(item.historyKey)) selected += item.historyKey
        paint(item)
        renderActions()
    }

    private fun paint(item: IrisItem) {
        val (tile, check) = tiles[item.historyKey] ?: return
        val on = item.historyKey in selected
        check.text = if (on) "✓" else ""
        check.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(if (on) alphaSkin().accent else alphaSkin().background)
            setStroke(alphaDp(2), alphaSkin().accent)
        }
        check.visibility = if (item.token.isEmpty()) View.GONE else View.VISIBLE
        tile.contentDescription = item.label + if (on) ", selecionada" else ", não selecionada"
        tile.animate().scaleX(if (on) 0.94f else 1f).scaleY(if (on) 0.94f else 1f).setDuration(120).start()
    }

    private fun chosen() = items.filter { it.historyKey in selected }

    private fun renderActions() {
        actions.removeAllViews()
        if (items.isEmpty()) return
        val available = items.filter { it.token.isNotEmpty() }
        val all = available.isNotEmpty() && selected.size >= available.size
        val count = selected.size
        val chips = mutableListOf<View>(alphaChip(if (all) "Limpar seleção" else "Selecionar tudo", false) {
            if (all) selected.clear() else selected.addAll(available.map { it.historyKey })
            items.forEach(::paint)
            renderActions()
        })
        if (count > 0) {
            chips += alphaChip("Salvar no celular ($count)", true) { save(chosen()) }
            val archivable = chosen().count { it.archivable }
            if (archivable > 0) chips += alphaChip("Enviar ao Drive ($archivable)", true) {
                send(chosen().filter { it.archivable })
            }
        }
        actions.alphaAdd(alphaChips(chips))
        if (count > 0) actions.alphaAdd(alphaText("Destino no celular: ${destinationName()}", 12, alphaSkin().muted).apply {
            setPadding(0, alphaDp(8), 0, alphaDp(8))
            isFocusable = true
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener { pickFolder() }
        })
    }

    /** The chosen folder, or the library folder already granted for organizing. */
    private fun destination(): Uri? {
        val shaft = getSharedPreferences("shaft", Context.MODE_PRIVATE)
        val saved = preferences.getString("destination", null)
            ?: shaft.getString("folder", null) ?: shaft.getString("pictures", null) ?: return null
        val tree = Uri.parse(saved)
        return tree.takeIf { uri ->
            contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission }
        }
    }

    private fun destinationName(): String {
        val tree = destination() ?: return "escolher pasta (toque aqui)"
        return DocumentsContract.getTreeDocumentId(tree).substringAfter(':').ifEmpty { "armazenamento" } + " · alterar"
    }

    private fun save(list: List<IrisItem>) {
        val tree = destination()
        val api = source ?: return
        if (tree == null) {
            awaitingSave = list
            pickFolder()
            return
        }
        offerLibraryNotifications()
        IrisTransfers.save(this, api, list, tree)
    }

    private fun send(list: List<IrisItem>) {
        val api = source ?: return
        val target = drive ?: return
        AlertDialog.Builder(this).setTitle("Enviar ${images(list.size)} ao Drive?")
            .setMessage("Cada uma vai para a pasta do artista em Illusts/Danbooru ou Illusts/Shaft. " +
                "Arquivos com o mesmo nome não são duplicados.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Enviar") { _, _ ->
                offerLibraryNotifications()
                IrisTransfers.send(this, api, target, list)
            }.show()
    }

    @Suppress("DEPRECATION")
    private fun pickFolder() {
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK_FOLDER)
    }

    @Deprecated("Result from the system folder picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_FOLDER) return
        val pending = awaitingSave
        awaitingSave = emptyList()
        val tree = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" } ?: return
        try {
            contentResolver.takePersistableUriPermission(tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        } catch (_: SecurityException) {
            say("O Android não liberou a escrita nessa pasta. Escolha outra.")
            return
        }
        preferences.edit().putString("destination", tree.toString()).apply()
        say("Pasta de destino definida.")
        renderActions()
        if (pending.isNotEmpty()) save(pending)
    }

    private fun details(item: IrisItem) {
        val text = listOfNotNull(
            item.artists.joinToString { it.name.replace('_', ' ') }.takeIf { it.isNotEmpty() }?.let { "Autoria: $it" },
            item.size.takeIf { it > 0 }?.let { android.text.format.Formatter.formatShortFileSize(this, it) },
            "Conteúdo adulto".takeIf { item.adult }, "Gerada por IA".takeIf { item.ai },
            item.page.takeIf { it.isNotEmpty() },
        ).joinToString("\n")
        val choices = mutableListOf<Pair<String, () -> Unit>>()
        if (item.token.isNotEmpty()) {
            choices += "Ver a imagem" to { show(item) }
            choices += "Salvar no celular" to { save(listOf(item)) }
            if (item.archivable) choices += "Enviar ao Drive" to { send(listOf(item)) }
            choices += "Identificar personagem" to { identify(item) }
            if (canFavorite && item.platform == "danbooru") choices += "Favoritar no Danbooru" to { favorite(item) }
        }
        if (item.page.startsWith("https://")) choices += "Abrir a página original" to { openExternalBrowser(Uri.parse(item.page)) }
        val view = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(20), alphaDp(8), alphaDp(20), 0)
            addView(alphaText(text, 14, alphaSkin().muted))
        }
        lateinit var dialog: AlertDialog
        for ((name, action) in choices) view.alphaAdd(alphaButton(name) { dialog.dismiss(); action() }, 8)
        dialog = AlertDialog.Builder(this).setTitle(item.label)
            .setView(android.widget.ScrollView(this).apply { addView(view) })
            .setNegativeButton("Fechar", null).create()
        dialog.show()
    }

    private fun show(item: IrisItem) = work("Baixando o original…", replace = true) {
        val file = source?.original(item) ?: return@work
        val bitmap = Thumbnails.decode(file.bytes, resources.displayMetrics.widthPixels)
        if (bitmap == null) {
            say("Este aparelho não consegue exibir o formato. Salve o arquivo para abrir em outro app.")
            return@work
        }
        say("")
        AlertDialog.Builder(this).setTitle(item.label)
            .setView(ImageView(this).apply {
                setImageBitmap(bitmap)
                adjustViewBounds = true
                contentDescription = item.label
            })
            .setNegativeButton("Fechar", null).setPositiveButton("Salvar") { _, _ -> save(listOf(item)) }.show()
    }

    private fun identify(item: IrisItem) = work("Identificando…", replace = true) {
        val answer = source?.identify(item) ?: return@work
        say("")
        AlertDialog.Builder(this).setTitle("Identificação").setMessage(answer).setPositiveButton("Fechar", null).show()
    }

    private fun favorite(item: IrisItem) = work("Favoritando…", replace = true) {
        source?.favorite(item)
        say("Favoritado no Danbooru.")
    }

    private fun renderTransfer(state: IrisTransfers.State) {
        transfer.removeAllViews()
        if (state.running) {
            val panel = alphaPanel(14)
            panel.addView(alphaText("${state.label} · ${state.done} de ${state.total}", 14, weight = true))
            panel.alphaAdd(ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = state.total
                progress = state.done
                progressTintList = ColorStateList.valueOf(alphaSkin().accent)
            }, 8)
            panel.alphaAdd(alphaButton("Pausar") { IrisTransfers.cancel() }, 8)
            transfer.alphaAdd(panel)
        } else if (state.notice.isNotEmpty()) {
            transfer.alphaAdd(alphaText(state.notice, 14, alphaSkin().accent))
        }
        if (state.finished != finishedSeen) {
            finishedSeen = state.finished
            selected.clear()
            if (items.isNotEmpty()) renderResults(animate = false)
        }
    }

    private companion object {
        const val PICK_FOLDER = 501
    }
}
