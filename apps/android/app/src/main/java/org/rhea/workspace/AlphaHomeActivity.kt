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
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

class AlphaHomeActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("alpha-workspace", Context.MODE_PRIVATE) }
    private var workspace: AlphaWorkspace? = null
    private lateinit var hostLabel: TextView
    private lateinit var hostAction: TextView
    private lateinit var changeHost: TextView
    private val tiles = mutableListOf<View>()
    private var returning = false
    private lateinit var update: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        workspace = configuredWorkspace(this)
        val body = alphaRoot()
        addHeading(body)
        addWorkspace(body)
        update = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(update, 0)
        offerUpdate(update)
        addSection(body, "Bibliotecas", listOf(
            Module("Biblioteca local", "Organizar as imagens do aparelho", BrandMark.SHAFT, AlphaSkin.FILES,
                screen(ShaftMigrationActivity::class.java)),
            Module("Google Drive", "Navegar, enviar e organizar", BrandMark.DRIVE, AlphaSkin.DRIVE,
                online(screen(NativeDriveActivity::class.java))),
        ))
        addSection(body, "Módulos", listOf(
            Module("Íris", "Descobrir e guardar ilustrações", BrandMark.IRIS, AlphaSkin.IRIS,
                screen(IrisActivity::class.java)),
            Module("Arca", "Senhas e arquivos cifrados", BrandMark.ARCA, AlphaSkin.ARCA,
                online(screen(ArcaActivity::class.java))),
            Module("Nuvem", "Seus arquivos no Olympus", BrandMark.CLOUD, AlphaSkin.CLOUD,
                online(screen(CloudActivity::class.java))),
            Module("Catálogo do Drive", "Todas as imagens do seu Drive", BrandMark.CATALOG, AlphaSkin.DRIVE,
                online(screen(NativeDriveActivity::class.java) { putExtra("catalog", true) })),
            Module("Scrinium", "Abre o cofre no Obsidian", BrandMark.SCRINIUM, AlphaSkin.SCRINIUM) {
                openInstalled(listOf("md.obsidian"), "md.obsidian", "Obsidian")
            },
            Module("Telegram", "Abre o aplicativo oficial", BrandMark.TELEGRAM, AlphaSkin.TELEGRAM) {
                openInstalled(telegramApps, telegramApps.first(), "Telegram")
            },
            Module("Conexões MCP", "Assistentes e dispositivos conectados", BrandMark.RHEA, AlphaSkin.RHEA,
                online(screen(ConnectionsActivity::class.java))),
            Module("MEGA", "Explorar um link compartilhado", BrandMark.MEGA, AlphaSkin.MEGA,
                screen(NativeMegaActivity::class.java)),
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
    }

    private fun addHeading(body: LinearLayout) {
        val heading = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        heading.addView(ImageView(this).apply {
            setImageResource(R.drawable.olympus_original)
            scaleType = ImageView.ScaleType.FIT_CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, LinearLayout.LayoutParams(alphaDp(62), alphaDp(62)).apply { marginEnd = alphaDp(12) })
        heading.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(alphaTitle("Olympus").apply { setTextSize(30f) })
            alphaAdd(alphaText("Alpha · ${BuildConfig.VERSION_NAME.removeSuffix("-alpha")}", 13, AlphaPalette.mint), 2)
        }, LinearLayout.LayoutParams(0, -2, 1f))
        heading.addView(alphaText("α ${BuildConfig.VERSION_NAME.removeSuffix("-alpha")}", 13, AlphaPalette.mint, weight = true).apply {
            background = alphaBackground(AlphaPalette.card, AlphaShape.TAG, AlphaPalette.rule)
            setPadding(alphaDp(12), alphaDp(4), alphaDp(12), alphaDp(4))
        })
        body.alphaAdd(heading)
    }

    private fun addWorkspace(body: LinearLayout) {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = alphaBackground(AlphaPalette.card, AlphaShape.SURFACE, AlphaPalette.rule)
            setPadding(alphaDp(16), alphaDp(16), alphaDp(16), alphaDp(16))
        }
        card.alphaAdd(alphaText("Workspace", 16, weight = true))
        hostLabel = alphaText("", 14, AlphaPalette.muted)
        card.alphaAdd(hostLabel, 4)
        hostAction = alphaButton("", primary = true) {
            connectWorkspace()
        }
        card.alphaAdd(hostAction, 12)
        changeHost = alphaButton("Alterar endereço") { configure(null) }
        card.alphaAdd(changeHost, 8)
        card.alphaAdd(alphaText("A biblioteca local não precisa de uma conta. Conecte o workspace para usar os serviços online.", 13, AlphaPalette.muted), 10)
        body.alphaAdd(card, 16)
        refreshHost()
    }

    private fun refreshHost() {
        hostLabel.text = workspace?.label ?: "Informe o endereço da sua instalação."
        hostAction.text = "Entrar no workspace"
        changeHost.text = if (workspace == null) "Configurar endereço" else "Alterar endereço"
    }

    private class Module(
        val label: String, val description: String, val mark: BrandMark, val skin: AlphaSkin,
        val open: (View?) -> Unit,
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
                }
                tiles += tile
                row.addView(tile, LinearLayout.LayoutParams(0, -1, 1f).apply {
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
                    refreshHost()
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
        startActivity(Intent(this, NativeDriveActivity::class.java).putExtra("workspace-only", true))
    }

    private companion object {
        val telegramApps = listOf("org.telegram.messenger", "org.telegram.messenger.web", "org.thunderdog.challegram")
    }
}
