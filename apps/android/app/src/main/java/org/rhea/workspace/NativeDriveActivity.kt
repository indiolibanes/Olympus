package org.rhea.workspace

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.text.TextUtils
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class NativeDriveActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var drive: NativeDrive? = null
    private var load: Job? = null
    private var folder = "root"
    private var search = ""
    private var view = ""
    private var next = ""
    private var notice = ""
    private var lookingUp = false
    /** Opened from the local library only to compare: the Drive folders are not listed. */
    private var comparing = false
    /** Opened from Íris to compare the two Drive collections; nothing on the phone is read. */
    private var crossing = false
    private var comparison: Job? = null
    private var connected = false
    private var authenticating = false
    private var needsAccess = true
    private var workspaceOnly = false
    private var catalog = false
    private var transferAccount: String? = null
    private var transferFolder: DriveItem? = null
    private var transferFile: DriveItem? = null
    private var current: DriveListing? = null
    private var files = emptyList<DriveItem>()
    private val trail = mutableListOf<String>()
    private lateinit var status: TextView
    private lateinit var controls: LinearLayout
    private lateinit var tabs: LinearLayout
    private lateinit var location: LinearLayout
    private lateinit var actions: LinearLayout
    private lateinit var rows: LinearLayout
    private lateinit var work: LinearLayout
    private lateinit var find: EditText
    private lateinit var progress: ProgressBar
    private val thumbnails = mutableListOf<Job>()
    private var animateRows = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val workspace = configuredWorkspace(this)
        drive = workspace?.let { NativeDrive(applicationContext, it) }
        workspaceOnly = intent.getBooleanExtra("workspace-only", false) || savedInstanceState?.getBoolean("workspace-only") == true
        catalog = savedInstanceState?.getBoolean("catalog") ?: intent.getBooleanExtra("catalog", false)
        folder = savedInstanceState?.getString("folder") ?: "root"
        search = savedInstanceState?.getString("search").orEmpty()
        view = savedInstanceState?.getString("view").orEmpty()
        trail.addAll(savedInstanceState?.getStringArrayList("trail").orEmpty())
        crossing = savedInstanceState?.getBoolean("crossing") ?: intent.getBooleanExtra(EXTRA_CROSS, false)
        comparing = savedInstanceState?.getBoolean("comparing")
            ?: (crossing || intent.getBooleanExtra(EXTRA_COMPARE, false))
        transferAccount = savedInstanceState?.getString("transfer-account")
        transferFolder = savedInstanceState?.getString("transfer-folder")?.let {
            DriveItem(it, "", "application/vnd.google-apps.folder", null, null)
        }
        transferFile = savedInstanceState?.getString("transfer-file")?.let {
            DriveItem(it, "", "application/octet-stream", null,
                savedInstanceState.getLong("transfer-size", -1L).takeIf { value -> value >= 0 })
        }

        val body = alphaRoot()
        alphaModuleHeader(body,
            if (workspaceOnly) BrandMark.RHEA else if (catalog) BrandMark.CATALOG else BrandMark.DRIVE,
            if (workspaceOnly) "Conectar" else if (catalog) "Catálogo do Drive" else "Google Drive",
            if (workspaceOnly) "Este aparelho e o seu workspace" else if (catalog) "Todas as imagens da sua conta" else "")
        status = alphaText("", 14, alphaSkin().muted).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        body.alphaAdd(status, 14)
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            indeterminateTintList = ColorStateList.valueOf(alphaSkin().accent)
            visibility = View.GONE
        }
        body.alphaAdd(progress, 4)
        fun section() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        controls = section()
        body.alphaAdd(controls, 4)
        tabs = section()
        body.alphaAdd(tabs, 10)
        find = alphaField(if (catalog) "Buscar imagens" else "Buscar no Drive").apply {
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setText(search)
            visibility = View.GONE
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId != EditorInfo.IME_ACTION_SEARCH) return@setOnEditorActionListener false
                search = text.toString().trim()
                view = ""
                refresh()
                true
            }
        }
        body.alphaAdd(find, 10)
        location = section()
        body.alphaAdd(location, 12)
        actions = section()
        body.alphaAdd(actions, 8)
        work = section()
        body.alphaAdd(work, 8)
        rows = section()
        body.alphaAdd(rows, 8)
        scope.launch {
            var previous: ShaftStage? = null
            CloudLibraryWork.state.collect {
                renderWork(it)
                if (it.origin == drive?.workspace?.connectionKey &&
                    previous == ShaftStage.MOVING && it.stage == null && connected) refresh()
                previous = it.stage
            }
        }
        if (workspace == null) {
            notice = "Configure o endereço do workspace na tela inicial."
            render()
        } else if (!receive(intent.data)) {
            if (!comparing) refresh()
            else if (savedInstanceState == null) startComparison()
            else {
                render()
                renderWork(CloudLibraryWork.state.value)
            }
        }
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putBoolean("workspace-only", workspaceOnly)
        out.putBoolean("catalog", catalog)
        out.putString("folder", folder)
        out.putString("search", search)
        out.putString("view", view)
        out.putStringArrayList("trail", ArrayList(trail))
        out.putBoolean("comparing", comparing)
        out.putBoolean("crossing", crossing)
        out.putString("transfer-account", transferAccount)
        out.putString("transfer-folder", transferFolder?.id)
        out.putString("transfer-file", transferFile?.id)
        out.putLong("transfer-size", transferFile?.size ?: -1L)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (receive(intent.data)) return
        if (intent.getBooleanExtra(EXTRA_COMPARE, false) || intent.getBooleanExtra(EXTRA_CROSS, false)) {
            crossing = intent.getBooleanExtra(EXTRA_CROSS, false)
            comparing = true
            startComparison()
        } else if (!comparing) refresh()
    }

    private fun receive(uri: Uri?): Boolean {
        if (uri == null || uri.scheme != "org.rhea.workspace" || uri.authority != null) return false
        val api = drive ?: return false
        if (uri.path == "/drive/connected") { resume(); return true }
        if (uri.path != "/oauth/callback") return false
        intent.data = null
        load?.cancel()
        lookingUp = false
        load = scope.launch {
            authenticating = true
            notifyStatus("Concluindo a autorização do workspace…")
            try {
                api.access.complete(uri)
                authenticating = false
                val preferences = getSharedPreferences("alpha-workspace", MODE_PRIVATE)
                if (preferences.getBoolean(RETURN_HOME, false)) {
                    preferences.edit().remove(RETURN_HOME).apply()
                    // Signing in from the home card ends on that card, now showing the connection.
                    startActivity(Intent(this@NativeDriveActivity, AlphaHomeActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        .putExtra(AlphaHomeActivity.EXTRA_CONNECTED, true))
                    finish()
                } else resume()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                authenticating = false
                needsAccess = true
                notifyStatus("A autorização não foi concluída. Entre no workspace novamente.")
            }
        }
        return true
    }

    private fun resume() {
        if (comparing) startComparison() else refresh()
    }

    /** Starts at once; a local reading still running is paused first, because only one job runs at a time. */
    private fun startComparison() {
        val api = drive ?: return
        comparison?.cancel()
        load?.cancel()
        lookingUp = false
        comparison = scope.launch {
            notice = ""
            needsAccess = !api.access.isConnected()
            if (needsAccess) {
                notifyStatus("Entre no workspace para comparar com o Drive.")
                return@launch
            }
            if (CloudLibraryWork.state.value.stage == null) {
                val local = ShaftSession.get(applicationContext)
                while (LibraryWork.current != null) {
                    // Reading changes nothing, so it can stop. Moving, renaming and deleting are left to finish.
                    if (local.state.value.stage == ShaftStage.CHECKING) local.pause()
                    notifyStatus("Encerrando a operação da biblioteca local para comparar…")
                    delay(300)
                }
            }
            notice = ""
            render()
            if (crossing) CloudLibraryWork.cross(this@NativeDriveActivity, api)
            else CloudLibraryWork.compare(this@NativeDriveActivity, api)
            renderWork(CloudLibraryWork.state.value)
        }
    }

    private fun refresh(append: Boolean = false) {
        val api = drive ?: return
        if (authenticating) return
        val cursor = if (append) next else ""
        val parent = folder
        val term = search
        val mode = view
        load?.cancel()
        lookingUp = true
        notifyStatus(if (workspaceOnly) "Verificando a sessão do workspace…" else "Consultando o Drive…")
        load = scope.launch {
            try {
                needsAccess = !api.access.isConnected()
                if (needsAccess) {
                    connected = false
                    notice = if (workspaceOnly) "Autorize este aparelho para acessar o workspace." else "Entre no workspace para consultar o Drive."
                    return@launch
                }
                if (workspaceOnly) {
                    api.access.verifySession()
                    connected = false
                    notice = "Workspace conectado. Volte aos módulos nativos do Olympus."
                    return@launch
                }
                val listing = if (!catalog) api.listing(parent, term, mode, cursor)
                    else if (term.isNotEmpty()) api.listing(search = term, page = cursor, kind = "image", order = "modified")
                    else api.listing(page = cursor, kind = "image", since = "1970-01-01T00:00:00Z", order = "modified")
                connected = listing.connected
                if (append && current?.account != listing.account) {
                    files = emptyList()
                    current = null
                    next = ""
                    notice = "A conta mudou. Atualize a lista antes de continuar."
                } else {
                    current = listing
                    files = if (append) (files + listing.files).distinctBy(DriveItem::id) else listing.files
                    next = listing.next
                    if (!append) animateRows = true
                    notice = if (connected) listing.name else "Autorize sua conta Google para acessar o Drive."
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: NativeApiError) {
                if (error.status == 401) {
                    needsAccess = true
                    connected = false
                    files = emptyList()
                }
                notice = error.message.orEmpty()
            } catch (_: Exception) {
                notice = "Não foi possível consultar o workspace. Confira a conexão e tente novamente."
            } finally {
                if (kotlin.coroutines.coroutineContext[kotlinx.coroutines.Job]?.isCancelled != true) {
                    lookingUp = false
                    render()
                }
            }
        }
    }

    private fun login() {
        val api = drive ?: return
        load?.cancel()
        lookingUp = false
        load = scope.launch {
            authenticating = true
            getSharedPreferences("alpha-workspace", MODE_PRIVATE).edit().putBoolean(RETURN_HOME, intent.getBooleanExtra("from-home", false)).apply()
            notifyStatus("Preparando o acesso ao workspace…")
            try {
                notice = if (openExternalBrowser(api.access.loginUrl())) "Conclua o login no navegador; você retornará ao Olympus."
                    else "Nenhum navegador disponível para autorizar o acesso."
            } catch (error: CancellationException) {
                throw error
            } catch (error: NativeApiError) {
                notice = error.message.orEmpty()
            } catch (error: java.io.IOException) {
                notice = error.message ?: "Não foi possível conectar ao workspace. Tente novamente."
            } catch (_: Exception) {
                notice = "A autorização não está disponível. Confira a configuração do Cloudflare Access."
            } finally {
                authenticating = false
                render()
            }
        }
    }


    @Suppress("DEPRECATION")
    private fun pickUpload(parent: DriveItem) {
        transferAccount = current?.account
        transferFolder = parent
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }, 221)
    }

    @Suppress("DEPRECATION")
    private fun pickDownload(file: DriveItem) {
        transferAccount = current?.account
        transferFile = file
        startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = file.mime
            putExtra(Intent.EXTRA_TITLE, cleanDocumentName(file.name))
        }, 222)
    }

    @Deprecated("Result from the system document picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val api = drive ?: return
        val account = transferAccount ?: return
        val destination = data?.data
        if (resultCode == RESULT_OK && destination?.scheme == "content") {
            if (requestCode == 221) transferFolder?.let { CloudLibraryWork.upload(this, api, it, account, destination) }
            if (requestCode == 222) transferFile?.let { CloudLibraryWork.download(this, api, it, account, destination) }
        }
        transferAccount = null
        transferFolder = null
        transferFile = null
    }

    private fun go(target: String = "root", mode: String = "", asCatalog: Boolean = false) {
        if (asCatalog != catalog) {
            // The catalogue has its own header, so it is a screen of its own.
            startActivity(Intent(this, NativeDriveActivity::class.java).putExtra("catalog", asCatalog))
            finish()
            return
        }
        trail.clear()
        folder = target
        search = ""
        find.setText("")
        view = mode
        files = emptyList()
        refresh()
    }

    /** The trail keeps "view|folder" entries, so going up returns to the tab the walk started from. */
    private fun up() {
        val (mode, parent) = trail.removeAt(trail.lastIndex).split('|', limit = 2)
        view = mode
        folder = parent
        files = emptyList()
        refresh()
    }

    private fun open(item: DriveItem) {
        trail.add("$view|$folder")
        folder = item.id
        search = ""
        find.setText("")
        view = ""
        files = emptyList()
        refresh()
    }

    @Deprecated("Back walks up the Drive folders before leaving the screen.")
    override fun onBackPressed() {
        if (!catalog && connected && trail.isNotEmpty() && search.isEmpty()) up()
        else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    private fun authorizeDrive() {
        AlertDialog.Builder(this).setTitle("Autorizar o Google Drive")
            .setMessage("O Google vai pedir permissão para ler e organizar os arquivos da sua conta. A pasta a organizar é escolhida depois, por aqui.")
            .setNegativeButton("Cancelar", null).setPositiveButton("Continuar") { _, _ ->
                if (!openExternalBrowser(Uri.parse(drive!!.workspace.origin.toASCIIString() + drive!!.workspace.apiPath("/api/rhea/mobile-drive-connect")))) {
                    notifyStatus("Nenhum navegador disponível para autorizar o Drive.")
                }
            }.show()
    }

    private fun render() {
        status.text = if (connected && !lookingUp && notice.isNotBlank() && notice == current?.name) "Conta Google · $notice" else notice
        status.visibility = if (status.text.isEmpty()) View.GONE else View.VISIBLE
        progress.visibility = if (lookingUp || authenticating) View.VISIBLE else View.GONE
        controls.removeAllViews()
        val browsing = connected && !workspaceOnly && !comparing
        tabs.visibility = if (browsing) View.VISIBLE else View.GONE
        find.visibility = if (browsing) View.VISIBLE else View.GONE
        if (!browsing) {
            location.removeAllViews()
            actions.removeAllViews()
            rows.removeAllViews()
        }
        if (drive == null || lookingUp || authenticating) {
            if (browsing) {
                renderTabs()
                if (files.isEmpty()) {
                    location.removeAllViews()
                    actions.removeAllViews()
                    rows.removeAllViews()
                }
            }
            return
        }
        if (needsAccess) controls.alphaAdd(alphaButton("Entrar no workspace", primary = true, action = ::login), 8)
        else if (workspaceOnly) {
            controls.alphaAdd(alphaButton("Voltar aos módulos", primary = true) { finish() }, 8)
            controls.alphaAdd(alphaButton("Entrar novamente", action = ::login), 8)
        } else if (!connected && !comparing) {
            controls.alphaAdd(alphaButton("Autorizar o Google Drive", primary = true, action = ::authorizeDrive), 8)
            controls.alphaAdd(alphaButton("Atualizar") { refresh() }, 8)
        }
        if (!browsing) return
        renderTabs()
        renderLocation()
        renderActions()
        renderRows()
    }

    private fun renderTabs() {
        tabs.removeAllViews()
        val options = listOf("Arquivos" to "", "Recentes" to "recent", "Com estrela" to "starred",
            "Compartilhados" to "shared", "Drives" to "drives")
        val tab = trail.firstOrNull()?.substringBefore('|') ?: view
        val chips = options.map { (label, mode) ->
            alphaChip(label, !catalog && search.isEmpty() && tab == mode) { go(mode = mode) }
        }
        tabs.alphaAdd(alphaChips(chips + alphaChip("Catálogo", catalog) { go(asCatalog = true) }))
    }

    private fun renderLocation() {
        location.removeAllViews()
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        if (!catalog && trail.isNotEmpty() && search.isEmpty()) {
            bar.addView(alphaChip("‹", false, ::up).apply { contentDescription = "Pasta anterior"; minimumWidth = alphaDp(44) },
                LinearLayout.LayoutParams(-2, -2).apply { marginEnd = alphaDp(10) })
        }
        val title = when {
            search.isNotEmpty() -> "Resultados de “$search”"
            catalog -> counted(files.size, "imagem", "imagens") + if (next.isNotEmpty()) " até aqui" else ""
            else -> current?.folder?.name ?: when (view) {
                "shared" -> "Compartilhados comigo"
                "starred" -> "Com estrela"
                "recent" -> "Abertos recentemente"
                "drives" -> "Drives compartilhados"
                else -> "Meu Drive"
            }
        }
        bar.addView(alphaText(title, 19, weight = true).apply { alphaHeading() }, LinearLayout.LayoutParams(0, -2, 1f))
        bar.addView(alphaChip("↻", false) { files = emptyList(); refresh() }.apply {
            contentDescription = "Atualizar"
            minimumWidth = alphaDp(44)
        })
        location.alphaAdd(bar)
    }

    private fun renderActions() {
        actions.removeAllViews()
        val here = current?.folder
        if (catalog || here == null || search.isNotEmpty()) return
        actions.alphaAdd(alphaChips(listOf(
            alphaChip("＋ Enviar arquivo", true) { pickUpload(here) },
            alphaChip("Organizar por artista", false) { drive?.let { CloudLibraryWork.scan(this, it, here) } },
            alphaChip("Comparar com o celular", false) { drive?.let { CloudLibraryWork.compare(this, it) } },
            alphaChip("Pixiv × Danbooru", false) { drive?.let { CloudLibraryWork.cross(this, it) } },
        )))
    }

    private fun renderRows() {
        thumbnails.forEach(Job::cancel)
        thumbnails.clear()
        rows.removeAllViews()
        if (files.isEmpty()) {
            rows.alphaAdd(alphaPanel(22).apply {
                addView(alphaText(if (search.isNotEmpty()) "Nada encontrado." else "Nada por aqui ainda.", 15, alphaSkin().muted)
                    .apply { gravity = Gravity.CENTER })
            }, 6)
            return
        }
        val shown = mutableListOf<View>()
        if (catalog) renderGrid(shown) else {
            val folders = files.filter(DriveItem::folder)
            val others = files.filterNot(DriveItem::folder)
            if (folders.isNotEmpty()) renderFolders(folders, shown)
            if (others.isNotEmpty()) renderFiles(others, shown)
        }
        if (next.isNotEmpty()) rows.alphaAdd(alphaButton("Carregar mais") { refresh(append = true) }, 12)
        if (animateRows) alphaCascade(shown, 30L)
        animateRows = false
    }

    private fun label(text: String) = alphaText(text, 13, alphaSkin().muted, weight = true).apply { alphaHeading() }

    private fun renderFolders(folders: List<DriveItem>, shown: MutableList<View>) {
        rows.alphaAdd(label("Pastas · ${folders.size}"), 6)
        val columns = if (resources.configuration.fontScale > 1.2f) 1 else if (resources.configuration.screenWidthDp >= 600) 3 else 2
        for (group in folders.chunked(columns)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (item in group) {
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    minimumHeight = alphaDp(60)
                    setPadding(alphaDp(12), alphaDp(10), alphaDp(10), alphaDp(10))
                    background = alphaRipple(alphaSkin().card, AlphaShape.CONTROL)
                    isFocusable = true
                    contentDescription = "Pasta ${item.name}"
                    accessibilityDelegate = alphaButtonAccessibility
                    setOnClickListener { open(item) }
                    addView(ImageView(this@NativeDriveActivity).apply {
                        setImageResource(R.drawable.ic_folder)
                        setColorFilter(alphaSkin().accent)
                    }, LinearLayout.LayoutParams(alphaDp(30), alphaDp(30)).apply { marginEnd = alphaDp(10) })
                    addView(alphaText(item.name, 14, weight = true).apply {
                        maxLines = 2
                        ellipsize = TextUtils.TruncateAt.END
                    }, LinearLayout.LayoutParams(0, -2, 1f))
                }
                shown += card
                row.addView(card, LinearLayout.LayoutParams(0, if (group.size == columns) -1 else -2, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(8)
                })
            }
            repeat(columns - group.size) {
                row.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f).apply { marginStart = alphaDp(8) })
            }
            rows.alphaAdd(row, 8)
        }
    }

    private fun renderFiles(items: List<DriveItem>, shown: MutableList<View>) {
        rows.alphaAdd(label("Arquivos · ${items.size}"), 16)
        for ((index, item) in items.withIndex()) {
            if (index > 0) rows.addView(View(this).apply { setBackgroundColor(alphaSkin().rule and 0x55FFFFFF) },
                LinearLayout.LayoutParams(-1, alphaDp(1)))
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                minimumHeight = alphaDp(64)
                setPadding(alphaDp(4), alphaDp(8), alphaDp(4), alphaDp(8))
                background = alphaRipple(Color.TRANSPARENT, AlphaShape.TAG)
                isFocusable = true
                contentDescription = "${item.name}, ${describe(item)}"
                accessibilityDelegate = alphaButtonAccessibility
                setOnClickListener { details(item) }
            }
            row.addView(preview(item, 48), LinearLayout.LayoutParams(alphaDp(48), alphaDp(48)).apply { marginEnd = alphaDp(12) })
            row.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(alphaText(item.name, 15).apply {
                    maxLines = 1
                    ellipsize = TextUtils.TruncateAt.MIDDLE
                })
                addView(alphaText(describe(item), 12, alphaSkin().muted))
            }, LinearLayout.LayoutParams(0, -2, 1f))
            shown += row
            rows.alphaAdd(row, 0)
        }
    }

    private fun renderGrid(shown: MutableList<View>) {
        val columns = (resources.configuration.screenWidthDp / 120).coerceIn(3, 6)
        for (group in files.filterNot(DriveItem::folder).chunked(columns)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (item in group) {
                val tile = preview(item, 130, square = true).apply {
                    contentDescription = item.name
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
                    isFocusable = true
                    setOnClickListener { details(item) }
                }
                shown += tile
                row.addView(tile, LinearLayout.LayoutParams(0, -2, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(6)
                })
            }
            repeat(columns - group.size) {
                row.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f).apply { marginStart = alphaDp(6) })
            }
            rows.alphaAdd(row, 6)
        }
    }

    /** A thumbnail when Drive has one, otherwise a badge with the file type. */
    private fun preview(item: DriveItem, sizeDp: Int, square: Boolean = false): FrameLayout {
        val skin = alphaSkin()
        val frame = object : FrameLayout(this) {
            override fun onMeasure(widthSpec: Int, heightSpec: Int) =
                super.onMeasure(widthSpec, if (square) widthSpec else heightSpec)
        }
        frame.background = alphaBackground(skin.card, AlphaShape.CONTROL)
        frame.clipToOutline = true
        val kind = item.name.substringAfterLast('.', "").uppercase().take(4)
            .ifEmpty { item.mime.substringAfterLast('.').substringAfterLast('/').uppercase().take(4) }
        val tint = when {
            item.mime.startsWith("image/") -> skin.accent
            item.mime.startsWith("video/") -> 0xFFFF9BA8.toInt()
            item.mime.startsWith("audio/") -> 0xFFC9A6FF.toInt()
            item.mime == "application/pdf" -> 0xFFFF8A75.toInt()
            item.mime.startsWith("application/vnd.google-apps") -> 0xFF8FE3B0.toInt()
            else -> skin.muted
        }
        frame.addView(alphaText(kind, 11, tint, weight = true).apply { gravity = Gravity.CENTER },
            FrameLayout.LayoutParams(-1, -1))
        val api = drive
        if (item.preview && api != null) {
            val image = ImageView(this)
            frame.addView(image, FrameLayout.LayoutParams(-1, -1))
            Thumbnails.load(scope, image, "drive:${item.id}:${item.version}", alphaDp(sizeDp)) {
                api.access.bytes("/api/rhea/mobile-drive-image?id=${Uri.encode(item.id)}", limit = 12 * 1024 * 1024).bytes
            }?.let(thumbnails::add)
        }
        return frame
    }

    private fun describe(item: DriveItem): String {
        val kind = when {
            item.mime.startsWith("image/") -> "Imagem"
            item.mime.startsWith("video/") -> "Vídeo"
            item.mime.startsWith("audio/") -> "Áudio"
            item.mime == "application/pdf" -> "PDF"
            item.mime.endsWith("google-apps.document") -> "Documento Google"
            item.mime.endsWith("google-apps.spreadsheet") -> "Planilha Google"
            item.mime.endsWith("google-apps.presentation") -> "Apresentação Google"
            else -> "Arquivo"
        }
        val date = item.modified.take(10).split('-').takeIf { it.size == 3 }?.reversed()?.joinToString("/")
        return listOfNotNull(kind, item.size?.let { Formatter.formatShortFileSize(this, it) }, date).joinToString(" · ")
    }

    private fun details(item: DriveItem) {
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(22), alphaDp(4), alphaDp(22), 0)
        }
        if (item.preview) content.alphaAdd(preview(item, 320, square = true))
        content.alphaAdd(alphaText(describe(item), 13, alphaSkin().muted), 10)
        val dialog = AlertDialog.Builder(this).setTitle(item.name).setView(content)
            .setNegativeButton("Fechar", null)
        if (item.size != null) dialog.setPositiveButton("Salvar cópia") { _, _ -> pickDownload(item) }
        val parent = current?.folder
        val account = current?.account
        if (parent != null && account != null && item.version != null) {
            dialog.setNeutralButton("Renomear") { _, _ -> rename(item, parent, account) }
        }
        dialog.show()
    }

    private fun rename(item: DriveItem, parent: DriveItem, account: String) {
        val input = EditText(this).apply { setText(item.name); selectAll() }
        AlertDialog.Builder(this).setTitle("Renomear no Drive").setView(input)
            .setNegativeButton("Cancelar", null).setPositiveButton("Salvar") { _, _ ->
                scope.launch {
                    try {
                        drive?.access?.request("/api/rhea/mobile-drive-rename", org.json.JSONObject()
                            .put("account", account).put("folder", parent.id).put("fileId", item.id)
                            .put("version", item.version).put("name", input.text.toString()))
                        files = emptyList()
                        refresh()
                    } catch (e: java.io.IOException) {
                        notifyStatus(e.message.orEmpty())
                    }
                }
            }.show()
    }

    private fun renderWork(state: CloudWorkState) {
        work.removeAllViews()
        val api = drive ?: return
        if (comparing && comparison?.isActive == true && state.stage == null) return
        if (state.origin != api.workspace.connectionKey) return
        if (state.stage != null) {
            val label = if (comparing && !crossing && state.sync == null && state.cross == null &&
                state.stage == ShaftStage.CHECKING) "Comparando com o Drive"
            else if (state.cross != null || crossing && state.stage == ShaftStage.CHECKING) "Comparando as coleções"
            else if (state.stage == ShaftStage.CHECKING) "Preparando a prévia"
            else if (state.sync != null) "Atualizando a biblioteca"
            else if (state.plan != null) "Movendo imagens" else "Transferindo arquivo"
            work.alphaAdd(alphaText(listOf(label, state.progress).filter { it.isNotBlank() }.joinToString(" · "), 15))
            work.alphaAdd(alphaButton("Pausar") { CloudLibraryWork.pause() }, 7)
            return
        }
        if (state.notice.isNotBlank()) work.alphaAdd(alphaText(state.notice, 15))
        state.sync?.let { renderSync(api, it) }
        state.cross?.let { renderCross(api, it) }
        if (comparing) {
            work.alphaAdd(alphaButton("Comparar de novo", action = ::startComparison), 7)
            if (!crossing) work.alphaAdd(alphaButton("Pixiv × Danbooru") { CloudLibraryWork.cross(this, api) }, 7)
            work.alphaAdd(alphaButton("Navegar pelo Drive") {
                crossing = false
                comparing = false
                refresh()
                renderWork(CloudLibraryWork.state.value)
            }, 7)
        }
        val plan = state.plan ?: return
        val folders = plan.ready.groupBy(DriveMove::destination)
        work.alphaAdd(alphaText("${plan.folder.name} · ${images(plan.ready.size)} prontas · ${plan.pending} pendentes · ${plan.excluded} sem destino seguro", 15), 7)
        if (folders.isEmpty()) return
        work.alphaAdd(alphaButton("Ver prévia por artista") {
            val entries = folders.entries.sortedBy { it.key }
            AlertDialog.Builder(this).setTitle("Prévia por artista")
                .setItems(entries.map { "${it.key} · ${images(it.value.size)}" }.toTypedArray()) { _, position ->
                    val group = entries[position]
                    AlertDialog.Builder(this).setTitle(group.key).setItems(group.value.map { it.file.name }.toTypedArray(), null)
                        .setPositiveButton("Fechar", null).show()
                }.setNegativeButton("Fechar", null).show()
        }, 7)
        work.alphaAdd(alphaButton("Mover ${images(plan.ready.size)}", primary = true) {
            AlertDialog.Builder(this).setTitle("Mover ${images(plan.ready.size)}?")
                .setMessage("Destino: pastas de artista em ${plan.folder.name}.")
                .setNegativeButton("Cancelar", null).setPositiveButton("Mover") { _, _ ->
                    CloudLibraryWork.move(this, api, plan)
                }.show()
        }, 7)
    }

    private fun renderCross(api: NativeDrive, plan: CrossPlan) {
        val identical = plan.matches.count { it.identical }
        val visual = plan.matches.size - identical
        work.alphaAdd(alphaText("Pixiv: ${images(plan.pixiv)} · Danbooru: ${images(plan.booru)} · " +
            "$identical idênticas" + if (plan.looked) " · $visual parecem a mesma" else "", 15), 7)
        if (plan.matches.isNotEmpty()) work.alphaAdd(alphaButton(
            "Comparar e escolher · ${plan.matches.size}", primary = true) {
            startActivity(Intent(this, DriveCrossActivity::class.java))
        }, 7)
        if (plan.candidates.isNotEmpty()) work.alphaAdd(alphaButton(
            "Procurar a mesma imagem salva de outro jeito · ${plan.candidates.size}") {
            CloudLibraryWork.crossVisual(this, api, plan)
        }, 7)
        if (plan.matches.isEmpty() && plan.candidates.isEmpty()) {
            work.alphaAdd(alphaText("Nenhuma cópia do Danbooru repete um arquivo do Pixiv.", 14, alphaSkin().muted), 4)
        }
    }

    private fun renderSync(api: NativeDrive, plan: SyncPlan) {
        work.alphaAdd(alphaText("${images(plan.upload.size)} a enviar · ${plan.duplicates.size} já no Drive · " +
            "${plan.repeated.size} repetidas no celular · ${plan.conflicts.size} com mesmo nome e conteúdo diferente", 15), 7)
        fun list(title: String, names: List<String>) {
            if (names.isEmpty()) return
            work.alphaAdd(alphaButton("$title · ${names.size}") {
                AlertDialog.Builder(this).setTitle(title).setItems(names.toTypedArray(), null)
                    .setPositiveButton("Fechar", null).show()
            }, 7)
        }
        fun label(file: LocalArtwork) = "${file.folder}/${file.name}"
        list("Já no Drive", plan.duplicates.map { label(it.local) })
        list("Repetidas no celular", plan.repeated.map(::label))
        list("Mesmo nome, conteúdo diferente", plan.conflicts.map(::label))
        list("Fora de pasta de artista, ainda não enviadas", plan.unsorted.map(::label))
        if (plan.upload.isNotEmpty()) work.alphaAdd(alphaButton("Enviar ${images(plan.upload.size)}", primary = true) {
            AlertDialog.Builder(this).setTitle("Enviar ${images(plan.upload.size)}?")
                .setMessage("Destino: Illusts/Shaft, nas pastas de artista. As duplicadas não serão enviadas.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Enviar") { _, _ -> CloudLibraryWork.send(this, api, plan) }.show()
        }, 7)
        if (plan.duplicates.isNotEmpty()) work.alphaAdd(alphaButton("Excluir duplicadas do aparelho") {
            AlertDialog.Builder(this).setTitle("Excluir ${images(plan.duplicates.size)} do aparelho?")
                .setMessage("Elas têm o mesmo conteúdo de um arquivo no Drive, que será conferido de novo. " +
                    "A exclusão no celular é permanente.")
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Excluir") { _, _ -> CloudLibraryWork.deleteDuplicates(this, api, plan) }.show()
        }, 7)
    }

    private fun notifyStatus(text: String) { notice = text; render() }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_COMPARE = "compare"
        const val EXTRA_CROSS = "cross"
        private const val RETURN_HOME = "return-home"
    }
}
