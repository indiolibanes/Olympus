package org.rhea.workspace

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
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

class AlphaHomeActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("alpha-workspace", Context.MODE_PRIVATE) }
    private var workspace: AlphaWorkspace? = null
    private lateinit var hostLabel: TextView
    private lateinit var hostAction: TextView
    private lateinit var changeHost: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        workspace = configuredWorkspace(this)
        val body = alphaRoot()
        addHeading(body)
        addWorkspace(body)
        addSection(body, "Armazenamento", listOf(
            route("Google Drive", "Pasta de trabalho, busca e organização", R.drawable.ic_alpha_drive, AlphaDestination.DRIVE),
            route("Meu Drive", "Explorador completo da conta", R.drawable.ic_alpha_drive, AlphaDestination.FULL_DRIVE),
            route("Envios", "Adicionar arquivos e acompanhar a fila", R.drawable.ic_alpha_upload, AlphaDestination.UPLOAD),
            route("MEGA", "Pastas compartilhadas e catálogo", R.drawable.ic_alpha_mega, AlphaDestination.MEGA),
            route("Nuvem", "Acervo e armazenamento via Telegram", R.drawable.ic_alpha_telegram, AlphaDestination.CLOUD),
        ))
        addSection(body, "Biblioteca e mídias", listOf(
            route("Telegram", "Catálogo, metadados e reconstrução", R.drawable.ic_alpha_telegram, AlphaDestination.TELEGRAM),
            route("Íris", "Descoberta, artistas, ZIPs e transferências", R.drawable.iris_original, AlphaDestination.IRIS),
            route("Acervo Íris", "Organizar e comparar ilustrações", R.drawable.ic_alpha_catalog, AlphaDestination.IRIS_COLLECTION),
            route("Catálogo do Drive", "Busca de imagens por referência", R.drawable.ic_alpha_catalog, AlphaDestination.CATALOG),
        ))
        addSection(body, "Integrações", listOf(
            route("RHEA · MCP", "Assistentes, autorizações e permissões", R.drawable.ic_alpha_assistant, AlphaDestination.ASSISTANTS),
            route("Scrinium", "Cópias cifradas e acesso ao Obsidian", R.drawable.ic_alpha_files, AlphaDestination.SCRINIUM),
            route("Contas e serviços", "Conexões e consentimentos do Drive", R.drawable.ic_alpha_link, AlphaDestination.DRIVE_SETTINGS),
        ))
        addSection(body, "Ferramentas Android", listOf(
            Module("Arquivos locais", "Abrir, receber, compartilhar e salvar atalhos", R.drawable.ic_alpha_files) {
                startActivity(Intent(this, AlphaFilesActivity::class.java))
            },
            Module("Organizar biblioteca", "Shaft no aparelho e Pixiv no Drive", R.drawable.ic_alpha_shaft) {
                startActivity(Intent(this, LibraryChooserActivity::class.java))
            },
            nativeRoute("Meu Drive nativo", "Navegar, buscar e transferir", R.drawable.ic_alpha_drive, AlphaDestination.FULL_DRIVE),
            nativeRoute("MEGA nativo", "Explorar um link compartilhado", R.drawable.ic_alpha_mega, AlphaDestination.MEGA),
            nativeRoute("Íris nativa", "Consultar uma galeria", R.drawable.iris_original, AlphaDestination.IRIS),
            nativeRoute("Telegram nativo", "Consultar status e tópicos", R.drawable.ic_alpha_telegram, AlphaDestination.TELEGRAM),
            nativeRoute("Catálogo nativo", "Consultar coleções", R.drawable.ic_alpha_catalog, AlphaDestination.CATALOG),
            nativeRoute("MCP nativo", "Consultar conexões", R.drawable.ic_alpha_assistant, AlphaDestination.ASSISTANTS),
        ))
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
            alphaAdd(alphaText("Alpha · 0.0.1", 13, AlphaPalette.mint), 2)
        }, LinearLayout.LayoutParams(0, -2, 1f))
        heading.addView(alphaText("α 0.0.1", 13, AlphaPalette.mint, weight = true).apply {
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
            if (workspace == null) configure(null) else open(AlphaDestination.HOME)
        }
        card.alphaAdd(hostAction, 12)
        changeHost = alphaButton("Alterar endereço") { configure(null) }
        card.alphaAdd(changeHost, 8)
        card.alphaAdd(alphaText("Os módulos completos usam o workspace HTTPS e a sessão segura do navegador. As ferramentas Android também estão abaixo.", 13, AlphaPalette.muted), 10)
        body.alphaAdd(card, 16)
        refreshHost()
    }

    private fun refreshHost() {
        hostLabel.text = workspace?.label ?: "Informe o endereço da sua instalação."
        hostAction.text = if (workspace == null) "Configurar endereço" else "Abrir workspace"
        changeHost.visibility = if (workspace == null) View.GONE else View.VISIBLE
    }

    private data class Module(val label: String, val description: String, val icon: Int, val open: () -> Unit)

    private fun route(label: String, description: String, icon: Int, destination: AlphaDestination): Module =
        Module(label, description, icon) { open(destination) }

    private fun nativeRoute(label: String, description: String, icon: Int, destination: AlphaDestination): Module =
        Module(label, description, icon) { openNative(destination) }

    private fun addSection(body: LinearLayout, name: String, modules: List<Module>) {
        val label = alphaText(name, 20, weight = true).apply { alphaHeading() }
        body.alphaAdd(label, 24)
        val twoColumns = resources.configuration.screenWidthDp >= 360 && resources.configuration.fontScale <= 1.2f
        for (items in modules.chunked(if (twoColumns) 2 else 1)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (item in items) {
                val tile = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    minimumHeight = alphaDp(116)
                    setPadding(alphaDp(12), alphaDp(12), alphaDp(12), alphaDp(12))
                    background = alphaRipple(AlphaPalette.card, AlphaShape.SURFACE, AlphaPalette.rule)
                    isFocusable = true
                    contentDescription = "${item.label}. ${item.description}"
                    accessibilityDelegate = alphaButtonAccessibility
                    setOnClickListener { item.open() }
                    addView(ImageView(this@AlphaHomeActivity).apply {
                        setImageResource(item.icon)
                        if (item.icon != R.drawable.iris_original) setColorFilter(AlphaPalette.mint)
                        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                    }, LinearLayout.LayoutParams(alphaDp(24), alphaDp(24)))
                    alphaAdd(alphaText(item.label, 16, weight = true), 8)
                    alphaAdd(alphaText(item.description, 13, AlphaPalette.muted), 4)
                }
                row.addView(tile, LinearLayout.LayoutParams(0, -1, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(8)
                })
            }
            body.alphaAdd(row, 8)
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

    private fun openNative(destination: AlphaDestination) {
        if (destination == AlphaDestination.MEGA) {
            startActivity(Intent(this, NativeMegaActivity::class.java))
            return
        }
        if (workspace == null) {
            configure { openNative(destination) }
            return
        }
        when (destination) {
            AlphaDestination.FULL_DRIVE -> startActivity(Intent(this, NativeDriveActivity::class.java))
            in NativeModuleActivity.supported -> startActivity(
                Intent(this, NativeModuleActivity::class.java).putExtra("module", destination.name))
            else -> open(destination)
        }
    }
}
