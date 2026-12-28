package org.rhea.workspace

import android.app.Activity
import android.app.ActivityOptions
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val SCRINIUM_RELEASE_URL = "https://github.com/indiolibanes/Olympus/releases/tag/scrinium-"

class AlphaHomeActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("alpha-workspace", Context.MODE_PRIVATE) }
    private var workspace: AlphaWorkspace? = null
    private lateinit var card: WorkspaceCard
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var checking: Job? = null
    private var link = Link.CHECKING
    private var justConnected = false
    private val tiles = mutableListOf<View>()
    private var returning = false
    private lateinit var update: LinearLayout
    private lateinit var pluginUpdate: LinearLayout
    private val plugin by lazy { ScriniumPlugin(applicationContext) }
    private var pluginWork: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        workspace = configuredWorkspace(this)
        justConnected = savedInstanceState == null && intent.getBooleanExtra(EXTRA_CONNECTED, false)
        val body = alphaRoot()
        addHeading(body)
        addWorkspace(body)
        update = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(update, 0)
        offerUpdate(update)
        pluginUpdate = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(pluginUpdate, 0)
        addSection(body, "Bibliotecas", listOf(
            Module("Biblioteca local", "Organizar as imagens do aparelho", BrandMark.PIXIV, AlphaSkin.PIXIV,
                screen(ShaftMigrationActivity::class.java)),
            Module("Google Drive", "Navegar, enviar e organizar", BrandMark.DRIVE, AlphaSkin.DRIVE,
                online(screen(NativeDriveActivity::class.java))),
        ))
        addSection(body, "Módulos", listOf(
            Module("Íris", "Descobrir e guardar ilustrações", BrandMark.IRIS, AlphaSkin.IRIS,
                screen(IrisActivity::class.java)),
            Module("Arca", "Senhas e arquivos cifrados", BrandMark.ARCA, AlphaSkin.ARCA,
                online(screen(ArcaActivity::class.java))),
            Module("Nuvem", "Séries, capas e fichas do acervo", BrandMark.CLOUD, AlphaSkin.CLOUD,
                online(screen(SeriesActivity::class.java))),
            Module("Catálogo do Drive", "Todas as imagens do seu Drive", BrandMark.CATALOG, AlphaSkin.DRIVE,
                online(screen(NativeDriveActivity::class.java) { putExtra("catalog", true) })),
            Module("Scrinium", "Abre o cofre no Obsidian", BrandMark.SCRINIUM, AlphaSkin.SCRINIUM,
                open = { openInstalled(listOf("md.obsidian"), "md.obsidian", "Obsidian") },
                extra = if (packageManager.getLaunchIntentForPackage("md.obsidian") != null)
                    "Instalar plugin ↓" to { startActivity(Intent(this, ScriniumSetupActivity::class.java)) }
                    else "Baixar plugin ↓" to ::downloadScrinium),
            Module("Telegram", "Organizar o acervo e abrir o app", BrandMark.TELEGRAM, AlphaSkin.TELEGRAM,
                online(screen(BibliotecaActivity::class.java))),
            Module("Conexões MCP", "Assistentes e dispositivos conectados", BrandMark.RHEA, AlphaSkin.RHEA,
                online(screen(ConnectionsActivity::class.java))),
            Module("MEGA", "Em desenvolvimento", BrandMark.MEGA, AlphaSkin.MEGA,
                screen(MegaSoonActivity::class.java)),
            Module("Arquivos locais", "Abrir, compartilhar e salvar", BrandMark.FILES, AlphaSkin.FILES,
                screen(AlphaFilesActivity::class.java)),
        ))
        body.alphaAdd(alphaText("No navegador", 20, weight = true).apply { alphaHeading() }, 24)
        body.alphaAdd(alphaButton("Fila de envios") { open(AlphaDestination.UPLOAD) }, 8)
        body.alphaAdd(alphaButton("Workspace completo") { open(AlphaDestination.HOME) }, 8)
    }

    override fun onResume() {
        super.onResume()
        // Windows come back one after another when a module is closed.
        if (returning) alphaCascade(tiles)
        returning = true
        checkWorkspace()
        checkPlugin()
    }

    /** Offers the newer plugin shipped in this app; nothing is written before the person accepts. */
    private fun checkPlugin() {
        if (pluginWork?.isActive == true) return
        pluginWork = scope.launch {
            val pending = withContext(Dispatchers.IO) { plugin.pendingUpdate() }
            pluginUpdate.removeAllViews()
            if (pending == null) return@launch
            pluginUpdate.alphaAdd(alphaText(
                "Há uma versão nova do plugin do Scrinium no seu cofre: ${pending.installed} → ${pending.bundled}.", 14), 16)
            pluginUpdate.alphaAdd(alphaButton("Atualizar plugin", primary = true) { confirmPluginUpdate(pending) }, 8)
        }
    }

    private fun confirmPluginUpdate(pending: ScriniumUpdate) {
        AlertDialog.Builder(this).setTitle("Atualizar o plugin para ${pending.bundled}?")
            .setMessage("Feche o Obsidian antes de continuar. Só os arquivos do plugin são trocados; " +
                "suas notas, a chave e os ajustes continuam como estão.")
            .setNegativeButton("Agora não", null)
            .setPositiveButton("Atualizar") { _, _ -> updatePlugin(pending) }
            .show()
    }

    private fun updatePlugin(pending: ScriniumUpdate) {
        if (pluginWork?.isActive == true) return
        pluginWork = scope.launch {
            val done = withContext(Dispatchers.IO) { runCatching { plugin.update(pending) }.isSuccess }
            if (done) pluginUpdate.removeAllViews()
            Toast.makeText(this@AlphaHomeActivity,
                if (done) "Plugin atualizado. Abra o Obsidian de novo."
                else "Não foi possível atualizar. Reinstale pelo botão “Instalar plugin”.",
                Toast.LENGTH_LONG).show()
        }
    }

    private fun addHeading(body: LinearLayout) {
        val heading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        heading.addView(BrandMarkView(this, BrandMark.OLYMPUS), LinearLayout.LayoutParams(alphaDp(64), alphaDp(64)).apply {
            marginEnd = alphaDp(14)
        })
        heading.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(alphaTitle("Olympus").apply { setTextSize(30f) })
            alphaAdd(alphaText("Alpha · ${BuildConfig.VERSION_NAME.removeSuffix("-alpha")}", 13, AlphaPalette.mint), 2)
        }, LinearLayout.LayoutParams(0, -2, 1f))
        body.alphaAdd(heading)
    }

    private fun addWorkspace(body: LinearLayout) {
        card = WorkspaceCard(this,
            signIn = ::connectWorkspace,
            configure = { configure(null) },
            connections = { startActivity(Intent(this, ConnectionsActivity::class.java)) },
            retry = { checkWorkspace() })
        body.alphaAdd(card.view, 16)
    }

    /** Asks the stored session whether this phone is still connected, and says so on the card. */
    private fun checkWorkspace() {
        checking?.cancel()
        val target = workspace
        if (target == null) {
            show(Link.UNSET)
            return
        }
        if (link != Link.CONNECTED) show(Link.CHECKING)
        checking = scope.launch {
            val access = NativeAccess(applicationContext, target)
            show(try {
                if (!access.isConnected()) Link.SIGNED_OUT
                else {
                    access.verifySession()
                    Link.CONNECTED
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: NativeApiError) {
                if (error.status == 401) Link.EXPIRED else Link.OFFLINE
            } catch (_: Exception) {
                Link.OFFLINE
            })
        }
    }

    private fun show(next: Link) {
        link = next
        card.show(next, workspace?.label)
        if (next == Link.CONNECTED && justConnected) {
            justConnected = false
            card.celebrate()
            Toast.makeText(this, "✓ Conectado ao workspace.", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra(EXTRA_CONNECTED, false)) justConnected = true
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private class Module(
        val label: String, val description: String, val mark: BrandMark, val skin: AlphaSkin,
        val open: (View?) -> Unit,
        /** A second action shown on the card itself. */
        val extra: Pair<String, () -> Unit>? = null,
    )

    /** Opens a module as a window growing out of its card. */
    private fun screen(target: Class<out Activity>, extras: Intent.() -> Unit = {}): (View?) -> Unit = { from ->
        val intent = Intent(this, target).apply(extras)
        val options = from?.let { ActivityOptions.makeClipRevealAnimation(it, 0, 0, it.width, it.height).toBundle() }
        startActivity(intent, options)
    }

    /** Same, after asking for the workspace address when there is none yet. */
    private fun online(open: (View?) -> Unit): (View?) -> Unit = { from ->
        if (workspace == null) configure { open(null) } else open(from)
    }

    private fun downloadScrinium() {
        if (!openExternalBrowser(Uri.parse(SCRINIUM_RELEASE_URL + plugin.bundledVersion()))) {
            Toast.makeText(this, "Nenhum navegador disponível.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun openInstalled(packages: List<String>, store: String, name: String) {
        val launch = packages.firstNotNullOfOrNull(packageManager::getLaunchIntentForPackage)
        if (launch != null) {
            startActivity(launch)
        } else if (!openExternalBrowser(Uri.parse("https://play.google.com/store/apps/details?id=$store"))) {
            Toast.makeText(this, "Instale o $name para abrir por aqui.", Toast.LENGTH_LONG).show()
        }
    }

    private fun addSection(body: LinearLayout, name: String, modules: List<Module>) {
        val label = alphaText(name, 20, weight = true).apply { alphaHeading() }
        body.alphaAdd(label, 24)
        val width = resources.configuration.screenWidthDp
        val columns = when {
            resources.configuration.fontScale > 1.2f || width < 340 -> 1
            width >= 720 -> 3
            else -> 2
        }
        for (items in modules.chunked(columns)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (item in items) {
                val tile = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    minimumHeight = alphaDp(148)
                    setPadding(alphaDp(14), alphaDp(14), alphaDp(14), alphaDp(14))
                    background = moduleRipple(item.skin)
                    isFocusable = true
                    contentDescription = "${item.label}. ${item.description}"
                    accessibilityDelegate = alphaButtonAccessibility
                    setOnClickListener { item.open(this) }
                    addView(BrandMarkView(this@AlphaHomeActivity, item.mark),
                        LinearLayout.LayoutParams(alphaDp(52), alphaDp(52)))
                    alphaAdd(alphaText(item.label, 16, item.skin.text, weight = true), 10)
                    alphaAdd(alphaText(item.description, 13, item.skin.muted), 4)
                    item.extra?.let { (text, action) -> alphaAdd(alphaChip(text, false, action), 8) }
                }
                tiles += tile
                row.addView(tile, LinearLayout.LayoutParams(0, if (items.size == columns) -1 else -2, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(10)
                })
            }
            repeat(columns - items.size) {
                row.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f).apply { marginStart = alphaDp(10) })
            }
            body.alphaAdd(row, 10)
        }
    }

    private fun configure(pending: (() -> Unit)? = null) {
        val field = EditText(this).apply {
            hint = "https://workspace.exemplo/olympus"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_DONE
            setText(workspace?.address.orEmpty())
            setSelectAllOnFocus(true)
        }
        val mirror = CheckBox(this).apply {
            text = "Espelho Private (API Relay)"
            isChecked = workspace?.mirror == true
        }
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(22), 0, alphaDp(22), 0)
            alphaAdd(field)
            alphaAdd(mirror, 8)
        }
        val dialog = AlertDialog.Builder(this).setTitle("Endereço do Olympus")
            .setMessage("Informe o endereço HTTPS da instalação. Marque o espelho Private apenas se o servidor usa /api/relay.")
            .setView(form).setNegativeButton("Cancelar", null).setPositiveButton("Salvar", null).create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val parsed = AlphaWorkspace.fromInput(field.text.toString(), mirror.isChecked)
                if (parsed == null) {
                    field.error = "Use o endereço HTTPS do workspace ou de uma página do Olympus."
                } else {
                    workspace = parsed
                    prefs.edit().putString("origin", parsed.address).putBoolean("mirror", parsed.mirror).apply()
                    link = Link.CHECKING
                    checkWorkspace()
                    dialog.dismiss()
                    pending?.invoke()
                }
            }
        }
        field.setOnEditorActionListener { _, actionId, _ ->
            if (actionId != EditorInfo.IME_ACTION_DONE) return@setOnEditorActionListener false
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick()
            true
        }
        dialog.show()
    }

    private fun open(destination: AlphaDestination) {
        val configured = workspace
        if (configured == null) {
            configure { open(destination) }
            return
        }
        openWorkspacePage(configured, destination)
    }

    private fun connectWorkspace() {
        if (workspace == null) {
            configure(::connectWorkspace)
            return
        }
        startActivity(Intent(this, NativeDriveActivity::class.java).putExtra("workspace-only", true)
            .putExtra("from-home", true))
    }

    companion object {
        const val EXTRA_CONNECTED = "connected"
    }
}
