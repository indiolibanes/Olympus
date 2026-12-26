package org.rhea.workspace

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.ImageView
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.PersistableBundle
import android.os.SystemClock
import android.provider.OpenableColumns
import android.text.InputType
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.IOException
import java.util.UUID
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * The Arca on the phone: everything is encrypted and decrypted here, and the workspace only
 * relays sealed bytes to the "Olympus Arca" folder in the account's Drive.
 */
class ArcaActivity : ModuleScreen() {
    private enum class Stage { LOADING, DISCONNECTED, CREATE, RECOVERY, LOCKED, OPEN }
    private class Stored(val id: String, val key: String, val meta: String, val modified: String)
    private class Listing(val connected: Boolean, val account: String, val header: ArcaCrypto.Header?, val items: List<Stored>)
    private class Entry(val item: Stored, val title: String, val kind: String, val name: String, val type: String, val size: Long,
        val note: Boolean, val folder: String, val uid: String)

    private var stage = Stage.LOADING
    private var listing: Listing? = null
    private var key: SecretKey? = null
    private var entries = emptyList<Entry>()
    // The folder being looked at; empty is the root. Folders are items, as in the web Arca.
    private var folder = ""
    private var recovery = ""
    private var picking = false
    private var lastUse = SystemClock.elapsedRealtime()
    private var pendingSave: ByteArray? = null
    private var dialog: AlertDialog? = null
    private lateinit var lockArea: LinearLayout
    private lateinit var content: LinearLayout
    private var padlock: PadlockView? = null
    private var biometric: CancellationSignal? = null
    private var biometricOffered = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.ARCA, "Arca", "Cifrada neste aparelho, guardada no seu Drive")
        lockArea = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL }
        body.alphaAdd(lockArea, 8)
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
        load()
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        lastUse = SystemClock.elapsedRealtime()
    }

    override fun onResume() {
        super.onResume()
        if (key != null && SystemClock.elapsedRealtime() - lastUse >= IDLE) lock("A Arca foi trancada depois de 10 minutos sem uso.")
        else if (stage == Stage.DISCONNECTED || (stage == Stage.LOADING && !busy)) load()
        picking = false
    }

    override fun onStop() {
        super.onStop()
        biometric?.cancel()
        biometric = null
        // Leaving the app locks the Arca; choosing a file to add or a place to save does not.
        if (!picking && !isChangingConfigurations) lock("")
    }

    private fun secure(on: Boolean) {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun show(builder: AlertDialog.Builder): AlertDialog {
        val built = builder.create()
        if (key != null) built.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        dialog?.dismiss()
        dialog = built
        built.show()
        return built
    }

    private fun lock(reason: String) {
        dialog?.dismiss()
        dialog = null
        val wasOpen = key != null || recovery.isNotEmpty()
        key = null
        entries = emptyList()
        folder = ""
        recovery = ""
        pendingSave?.fill(0)
        pendingSave = null
        if (!wasOpen) return
        secure(false)
        stage = Stage.LOCKED
        render()
        padlock?.showOpen()
        padlock?.post { padlock?.close() }
        say(reason)
    }

    private fun load() = work("Abrindo a Arca…") {
        val data = fetch()
        stage = when {
            !data.connected -> Stage.DISCONNECTED
            data.header == null -> Stage.CREATE
            else -> Stage.LOCKED
        }
        render()
    }

    private suspend fun fetch(): Listing {
        val raw = requireNotNull(access).bytes("/api/rhea/arca", limit = 4 * 1024 * 1024)
        val data = JSONObject(String(raw.bytes, Charsets.UTF_8))
        val header = data.optJSONObject("vault")?.let { vault ->
            fun slot(name: String) = vault.getJSONObject(name).let { ArcaCrypto.Slot(it.getString("salt"), it.getString("data")) }
            ArcaCrypto.Header(vault.getInt("revision"), vault.getInt("iterations"), slot("password"), slot("recovery"))
        }
        val items = data.objects("items").map { Stored(it.getString("id"), it.getString("key"), it.optString("meta"), it.optString("modified")) }
        return Listing(data.optBoolean("connected"), data.optString("account"), header, items).also { listing = it }
    }

    private fun json(header: ArcaCrypto.Header): JSONObject {
        fun slot(value: ArcaCrypto.Slot) = JSONObject().put("salt", value.salt).put("data", value.data)
        return JSONObject().put("v", 1).put("revision", header.revision).put("iterations", header.iterations)
            .put("password", slot(header.password)).put("recovery", slot(header.recovery))
    }

    private fun account() = mapOf("X-Rhea-Account" to listing?.account.orEmpty())

    private suspend fun read(vault: SecretKey, data: Listing): List<Entry> = withContext(Dispatchers.Default) {
        data.items.map { item ->
            val meta = runCatching { JSONObject(ArcaCrypto.openMeta(vault, item.key, item.meta)) }.getOrNull()
            Entry(item, meta?.optString("title").orEmpty().ifEmpty { "Item ilegível" }, meta?.optString("kind").orEmpty(),
                meta?.optString("name").orEmpty(), meta?.optString("type").orEmpty(), meta?.optLong("size") ?: 0L,
                meta?.optBoolean("note") == true, meta?.optString("folder").orEmpty(), meta?.optString("uid").orEmpty())
        }.sortedBy { it.title.lowercase() }
    }

    private fun password(hint: String) = alphaField(hint).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
    }

    private fun note(text: String) = alphaText(text, 14, alphaSkin().muted)

    private fun render() {
        content.removeAllViews()
        val lockVisible = stage == Stage.LOCKED || stage == Stage.CREATE || stage == Stage.DISCONNECTED || stage == Stage.LOADING
        if (lockVisible && padlock == null) {
            padlock = PadlockView(this).also {
                lockArea.addView(it, LinearLayout.LayoutParams(-1, alphaDp(230)))
            }
        } else if (!lockVisible) {
            lockArea.removeAllViews()
            padlock = null
        }
        when (stage) {
            Stage.LOADING -> Unit
            Stage.DISCONNECTED -> renderDisconnected()
            Stage.CREATE -> renderCreate()
            Stage.RECOVERY -> renderRecovery()
            Stage.LOCKED -> renderLocked()
            Stage.OPEN -> renderOpen()
        }
    }

    private fun renderDisconnected() {
        content.alphaAdd(note("A Arca guarda os arquivos cifrados numa pasta do seu Drive. Conecte a conta Google ao Olympus uma vez."))
        content.alphaAdd(alphaButton("Conectar a conta Google", primary = true) {
            workspace?.let { openWorkspacePage(it, AlphaDestination.ARCA) }
        }, 12)
        content.alphaAdd(alphaButton("Já conectei") { load() }, 8)
    }

    private fun renderCreate() {
        content.alphaAdd(note("Crie a senha da Arca. Ela não é enviada a lugar nenhum: sem ela e sem o código de recuperação, ninguém abre os itens."))
        val first = password("Senha (mínimo de 12 caracteres)")
        val again = password("Repita a senha")
        content.alphaAdd(first, 12)
        content.alphaAdd(again, 8)
        content.alphaAdd(alphaButton("Criar a Arca", primary = true) {
            val secret = first.text.toString()
            val problem = ArcaCrypto.passwordProblem(secret, again.text.toString())
            if (problem != null) say(problem) else create(secret)
        }, 12)
    }

    private fun create(secret: String) = work("Criando a Arca…") {
        val vault = withContext(Dispatchers.Default) { ArcaCrypto.create(secret) }
        requireNotNull(access).send("POST", "/api/rhea/arca?vault", json(vault.header), account())
        fetch()
        key = vault.key
        entries = emptyList()
        recovery = vault.recovery
        stage = Stage.RECOVERY
        secure(true)
        render()
    }

    private fun renderRecovery() {
        content.alphaAdd(alphaText("Anote o código de recuperação", 20, weight = true).apply { alphaHeading() })
        content.alphaAdd(note("É o único jeito de abrir a Arca se a senha for esquecida, e só aparece agora."), 6)
        content.alphaAdd(alphaPanel(18).apply {
            addView(alphaText(recovery.split('-').chunked(2).joinToString("\n") { it.joinToString("  ") }, 20).apply {
                typeface = resources.getFont(R.font.plex_mono)
                gravity = Gravity.CENTER
                setTextIsSelectable(true)
            })
        }, 12)
        content.alphaAdd(alphaButton("Copiar código") { copy(recovery) }, 10)
        content.alphaAdd(alphaButton("Já anotei", primary = true) {
            recovery = ""
            stage = Stage.OPEN
            render()
        }, 8)
    }

    private fun renderLocked() {
        val secret = password("Senha ou código de recuperação")
        content.alphaAdd(secret)
        content.alphaAdd(alphaButton("Destrancar", primary = true) {
            val typed = secret.text.toString()
            if (typed.isEmpty()) say("Digite a senha ou o código de recuperação.") else unlock(typed)
        }, 10)
        val binding = biometricBinding() ?: return
        if (!ArcaBiometrics.saved(this, binding)) return
        content.alphaAdd(alphaButton("Abrir com biometria") { biometricUnlock() }, 8)
        // Offered once when the screen opens; locking it again waits for a tap.
        if (!biometricOffered) {
            biometricOffered = true
            content.post { if (stage == Stage.LOCKED) biometricUnlock() }
        }
    }

    private fun biometricBinding(): String? = listing?.let { data ->
        data.header?.let { ArcaBiometrics.binding(data.account, it.password.salt) }
    }

    private fun biometricUnlock() {
        if (Build.VERSION.SDK_INT < 30 || busy) return
        val binding = biometricBinding() ?: return
        biometric?.cancel()
        val signal = CancellationSignal().also { biometric = it }
        ArcaBiometrics.unlock(this, binding, signal, failed = { say(it) }) { raw ->
            work("Abrindo com biometria…") {
                val data = fetch()
                if (biometricBinding() != binding) {
                    raw.fill(0)
                    ArcaBiometrics.forget(this)
                    render()
                    say("A senha ou a conta mudou. Digite a senha.")
                    return@work
                }
                val vault: SecretKey = SecretKeySpec(raw, "AES")
                raw.fill(0)
                reveal(vault, data)
            }
        }
    }

    /** Seals the open vault key behind the phone's biometric, after the system confirms it is them. */
    private fun rememberWithBiometrics() {
        if (Build.VERSION.SDK_INT < 30) return
        val vault = key ?: return
        val binding = biometricBinding() ?: return
        biometric?.cancel()
        val signal = CancellationSignal().also { biometric = it }
        ArcaBiometrics.enroll(this, vault.encoded, binding, signal) { problem ->
            say(problem ?: "Biometria ativada neste aparelho.")
            if (stage == Stage.OPEN && key != null) render()
        }
    }

    private fun offerBiometrics() {
        val binding = biometricBinding() ?: return
        if (!ArcaBiometrics.available(this) || ArcaBiometrics.saved(this, binding) ||
            ArcaBiometrics.declined(this, binding)) return
        // Drawn like the Arca itself instead of a stock system question.
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(alphaDp(22), alphaDp(14), alphaDp(22), alphaDp(16))
        }
        panel.addView(BrandMarkView(this, BrandMark.ARCA), LinearLayout.LayoutParams(alphaDp(72), alphaDp(72)))
        panel.alphaAdd(alphaTitle("Abrir com biometria?").apply { setTextSize(24f); gravity = Gravity.CENTER }, 12)
        panel.alphaAdd(note("Da próxima vez, a digital ou o rosto abre a Arca neste aparelho. A senha não é guardada.")
            .apply { gravity = Gravity.CENTER }, 8)
        panel.alphaAdd(alphaButton("Ativar", primary = true) {
            dialog?.dismiss()
            rememberWithBiometrics()
        }, 18)
        panel.alphaAdd(alphaButton("Agora não") {
            dialog?.dismiss()
            ArcaBiometrics.decline(this, binding)
        }, 8)
        show(AlertDialog.Builder(this).setView(ScrollView(this).apply { addView(panel) }))
    }

    private fun unlock(secret: String) = work("Conferindo a senha…") {
        val data = fetch()
        val header = data.header
        if (header == null) {
            stage = if (data.connected) Stage.CREATE else Stage.DISCONNECTED
            render()
            return@work
        }
        val vault = try {
            withContext(Dispatchers.Default) { ArcaCrypto.unlock(header, secret) }
        } catch (error: IllegalArgumentException) {
            say(error.message.orEmpty())
            return@work
        }
        reveal(vault, data)
        offerBiometrics()
    }

    private suspend fun reveal(vault: SecretKey, data: Listing) {
        val list = read(vault, data)
        content.removeAllViews()
        say("Destrancando…")
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            ?.hideSoftInputFromWindow(window.decorView.windowToken, 0)
        val opened = kotlinx.coroutines.CompletableDeferred<Unit>()
        padlock?.open { opened.complete(Unit) } ?: opened.complete(Unit)
        opened.await()
        key = vault
        entries = list
        stage = Stage.OPEN
        lastUse = SystemClock.elapsedRealtime()
        secure(true)
        say("")
        render()
    }

    private fun renderOpen() {
        content.alphaAdd(alphaChips(listOf(
            alphaChip("＋ Texto", true, ::addText),
            alphaChip("＋ Arquivos", true, ::pickFile),
            alphaChip("＋ Pasta", true, ::addFolder),
            alphaChip("⇄ Transferir", false, ::openTransfer),
            alphaChip("Trancar", false) { lock("") },
            alphaChip("Trocar senha", false, ::changePassword),
            alphaChip("Novo código", false, ::renewCode),
        )))
        addBiometricControl()
        val folders = folders()
        if (folder !in folders) folder = ""
        folders[folder]?.let { renderTrail(it, folders) }
        // Quick notes live at the root, as on the web.
        if (folder.isEmpty()) {
            val draft = noteField("Escreva uma nota…", "")
            content.alphaAdd(draft, 12)
            content.alphaAdd(alphaButton("Guardar nota", primary = true) { saveNote(draft.text.toString(), null) }, 8)
        }
        val inside = folders.values.filter { folderOf(it, folders) == folder }
        val here = entries.filter { it.kind != "folder" && (if (it.note) folder.isEmpty() else folderOf(it, folders) == folder) }
        if (inside.isEmpty() && here.isEmpty()) {
            content.alphaAdd(alphaPanel(22).apply {
                addView(note(if (folder.isEmpty()) "A Arca está vazia." else "Esta pasta está vazia.").apply { gravity = Gravity.CENTER })
            }, 14)
            return
        }
        val rows = mutableListOf<View>()
        var pair: LinearLayout? = null
        // Quick notes come first, newest first; blocks and files follow by name.
        val (notes, others) = here.partition { it.note }
        (inside + notes.sortedByDescending { it.item.modified } + others).forEachIndexed { index, entry ->
            val isFolder = entry.kind == "folder"
            val tone = TONES[(index - inside.size).coerceAtLeast(0) % TONES.size]
            val row = alphaPanel(14).apply {
                gravity = Gravity.TOP
                background = if (isFolder) alphaRipple(alphaSkin().card, AlphaShape.CONTROL, alphaSkin().accent)
                    else alphaRipple(tone, AlphaShape.CONTROL, tone)
                isFocusable = true
                accessibilityDelegate = alphaButtonAccessibility
                setOnClickListener {
                    if (isFolder) {
                        folder = entry.uid
                        render()
                    } else open(entry)
                }
            }
            val logo = if (isFolder || entry.note) null else serviceIcon(entry.title)
            if (logo != null) row.addView(serviceLogo(logo), LinearLayout.LayoutParams(alphaDp(36), alphaDp(36)))
            else row.addView(alphaText(if (isFolder) "📁" else if (entry.note) "✎" else if (entry.kind == "text") "¶" else "⎙", 22, Color.WHITE))
            row.addView(alphaText(entry.title, 15, Color.WHITE, weight = true))
            val detail = if (isFolder) {
                val count = entries.count { !it.note && it.folder == entry.uid }
                "Pasta · $count " + if (count == 1) "item" else "itens"
            } else (if (entry.note) "Nota" else if (entry.kind == "text") "Texto" else "Arquivo") + " · " +
                Formatter.formatShortFileSize(this, entry.size)
            row.addView(alphaText(detail, 13, Color.WHITE))
            rows += row
            // Two columns, as on the web; a lone last block keeps the width of one.
            if (index % 2 == 0) pair = LinearLayout(this).also {
                it.orientation = LinearLayout.HORIZONTAL
                it.weightSum = 2f
                content.alphaAdd(it, 8)
            }
            pair?.addView(row, LinearLayout.LayoutParams(0, -1, 1f).apply {
                if (index % 2 == 1) marginStart = alphaDp(8)
            })
        }
        alphaCascade(rows)
    }

    /** On white, so every brand colour stays legible over the card tones. */
    private fun serviceLogo(icon: Int) = ImageView(this).apply {
        setImageResource(icon)
        setPadding(alphaDp(7), alphaDp(7), alphaDp(7), alphaDp(7))
        background = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = alphaDp(10).toFloat()
        }
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private fun folders() = entries.filter { it.kind == "folder" && it.uid.isNotEmpty() }.associateBy { it.uid }

    /** Items whose folder no longer exists are shown at the root rather than hidden. */
    private fun folderOf(entry: Entry, folders: Map<String, Entry>) = if (entry.folder in folders) entry.folder else ""

    private fun renderTrail(current: Entry, folders: Map<String, Entry>) {
        val parent = folderOf(current, folders)
        content.alphaAdd(alphaText("📁 " + current.title, 20, weight = true).apply { alphaHeading() }, 12)
        content.alphaAdd(alphaChips(listOf(
            alphaChip("‹ " + (folders[parent]?.title ?: "Arca"), false) { folder = parent; render() },
            alphaChip("Renomear pasta", false) { renameFolder(current) },
            alphaChip("Apagar pasta", false) { removeFolder(current) },
        )), 6)
    }

    private fun folderMeta(title: String, parent: String, uid: String) = JSONObject().put("kind", "folder").put("title", title)
        .put("size", title.toByteArray(Charsets.UTF_8).size).put("uid", uid).put("folder", parent.ifEmpty { null })

    private fun askFolderName(heading: String, value: String, done: (String) -> Unit) {
        val name = alphaField("Nome da pasta").apply { setText(value) }
        val built = show(AlertDialog.Builder(this).setTitle(heading).setView(form(name))
            .setNegativeButton("Cancelar", null).setPositiveButton("Salvar", null))
        built.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val typed = name.text.toString().trim().take(120)
            if (typed.isEmpty()) name.error = "Dê um nome à pasta."
            else {
                built.dismiss()
                done(typed)
            }
        }
    }

    private fun addFolder() = askFolderName("Nova pasta", "") {
        store(folderMeta(it, folder, UUID.randomUUID().toString()), it.toByteArray(Charsets.UTF_8))
    }

    private fun renameFolder(entry: Entry) = askFolderName("Renomear pasta", entry.title) {
        store(folderMeta(it, entry.folder, entry.uid), it.toByteArray(Charsets.UTF_8), entry.item.id)
    }

    private fun removeFolder(entry: Entry) {
        if (entries.any { it.folder == entry.uid }) {
            say("Esvazie a pasta antes de apagar.")
            return
        }
        confirmDelete(entry)
    }

    /** A full-width button, not a chip at the end of a row that scrolls out of sight. */
    private fun addBiometricControl() {
        val binding = biometricBinding() ?: return
        val reason = ArcaBiometrics.unavailable(this)
        when {
            reason != null -> content.alphaAdd(note(reason), 8)
            ArcaBiometrics.saved(this, binding) -> content.alphaAdd(alphaButton("Desativar biometria") {
                ArcaBiometrics.forget(this)
                ArcaBiometrics.decline(this, binding)
                render()
                say("Biometria desativada neste aparelho.")
            }, 8)
            else -> content.alphaAdd(alphaButton("Ativar desbloqueio por biometria", primary = true,
                action = ::rememberWithBiometrics), 8)
        }
    }

    private fun noteField(hint: String, value: String) = alphaField(hint).apply {
        isSingleLine = false
        minLines = 2
        gravity = Gravity.TOP
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        setText(value)
    }

    private fun noteTitle(text: String) = text.trim().lineSequence().first().take(60)

    /** The same shape the web Arca uses, so notes show up on both. */
    private fun saveNote(text: String, replaces: String?) {
        val bytes = text.toByteArray(Charsets.UTF_8)
        when {
            text.isBlank() -> say("Escreva a nota.")
            bytes.size > 200_000 -> say("A nota está longa demais. Guarde como arquivo.")
            else -> store(JSONObject().put("kind", "text").put("title", noteTitle(text)).put("size", bytes.size)
                .put("note", true), bytes, replaces)
        }
    }

    /** Items never change in place: the edit is stored as a new one and the old one goes to the trash. */
    private fun editEntry(entry: Entry, bytes: ByteArray) {
        val editable = entry.kind == "text" && bytes.size <= 200_000
        if (entry.note && !editable) {
            say("A nota está longa demais. Guarde uma cópia como arquivo.")
            return
        }
        val title = alphaField("Nome").apply { setText(entry.title) }
        val text = noteField("Conteúdo", if (editable) String(bytes, Charsets.UTF_8) else "")
        val fields = listOfNotNull(title.takeUnless { entry.note }, text.takeIf { editable })
        val built = show(AlertDialog.Builder(this).setTitle(if (editable) "Editar" else "Renomear")
            .setView(form(*fields.toTypedArray()))
            .setNegativeButton("Cancelar", null).setPositiveButton("Salvar", null))
        built.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val name = title.text.toString().trim().take(120)
            val value = text.text.toString()
            when {
                entry.note && value.isBlank() -> text.error = "Escreva a nota."
                !entry.note && name.isEmpty() -> title.error = "Dê um nome ao item."
                editable && value.isEmpty() -> text.error = "Escreva o conteúdo."
                editable && value.toByteArray(Charsets.UTF_8).size > 200_000 -> text.error = "O texto está longo demais. Guarde como arquivo."
                else -> {
                    built.dismiss()
                    if (entry.note) saveNote(value, entry.item.id) else {
                        val next = if (editable) value.toByteArray(Charsets.UTF_8) else bytes
                        val meta = JSONObject().put("kind", entry.kind).put("title", name).put("size", next.size)
                        if (entry.kind == "file") meta.put("name", entry.name).put("type", entry.type)
                        meta.put("folder", entry.folder.ifEmpty { null })
                        store(meta, next, entry.item.id)
                    }
                }
            }
        }
    }

    private fun addText() {
        val title = alphaField("Nome do bloco")
        val text = alphaField("Conteúdo").apply {
            isSingleLine = false
            minLines = 5
            gravity = Gravity.TOP
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        }
        val form = form(title, text)
        val built = show(AlertDialog.Builder(this).setTitle("Guardar texto").setView(form)
            .setNegativeButton("Cancelar", null).setPositiveButton("Guardar", null))
        built.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val name = title.text.toString().trim().take(120)
            val value = text.text.toString()
            when {
                name.isEmpty() -> title.error = "Dê um nome ao bloco."
                value.isEmpty() -> text.error = "Escreva o conteúdo."
                else -> {
                    built.dismiss()
                    val bytes = value.toByteArray(Charsets.UTF_8)
                    store(JSONObject().put("kind", "text").put("title", name).put("size", bytes.size)
                        .put("folder", folder.ifEmpty { null }), bytes)
                }
            }
        }
    }

    private fun form(vararg views: View) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(alphaDp(22), alphaDp(8), alphaDp(22), 0)
        views.forEachIndexed { index, view -> alphaAdd(view, if (index == 0) 0 else 8) }
    }

    private fun openTransfer() {
        // Going to the transfer screen is not leaving the Arca, so it stays open.
        picking = true
        startActivity(Intent(this, TransferActivity::class.java))
    }

    @Suppress("DEPRECATION")
    private fun pickFile() {
        picking = true
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }, ADD)
    }

    @Deprecated("Result from the system document picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        picking = false
        if (requestCode == SAVE) {
            val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
            val bytes = pendingSave
            pendingSave = null
            if (uri != null && bytes != null) save(uri, bytes)
            return
        }
        if (requestCode != ADD || resultCode != RESULT_OK || key == null) return
        val clip = data?.clipData
        val uris = (if (clip != null) List(clip.itemCount) { clip.getItemAt(it).uri } else listOfNotNull(data?.data))
            .filter { it.scheme == "content" }
        if (uris.isNotEmpty()) addFiles(uris, folder)
    }

    private fun nameOf(uri: Uri): String {
        var name = "arquivo"
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) name = it.getString(0) ?: name
        }
        return name
    }

    /** At most one byte past the limit, so an oversized file is noticed without loading all of it. */
    private fun readBytes(uri: Uri): ByteArray? = runCatching {
        contentResolver.openInputStream(uri)?.use { input ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (output.size() <= ArcaCrypto.MAX_ITEM_BYTES) {
                val count = input.read(buffer)
                if (count < 0) break
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
    }.getOrNull()

    private fun addFiles(uris: List<Uri>, into: String) = work("Cifrando e guardando…") {
        val vault = key ?: return@work
        var done = 0
        val skipped = mutableListOf<String>()
        try {
            for ((index, uri) in uris.withIndex()) {
                if (key !== vault) return@work
                if (uris.size > 1) say("Guardando ${index + 1} de ${uris.size}…")
                val (name, bytes) = withContext(Dispatchers.IO) { runCatching { nameOf(uri) }.getOrDefault("arquivo") to readBytes(uri) }
                when {
                    bytes == null -> skipped += "$name: não foi possível ler"
                    bytes.isEmpty() -> skipped += "$name: está vazio"
                    bytes.size > ArcaCrypto.MAX_ITEM_BYTES -> skipped += "$name: passa de 10 MB"
                    else -> {
                        send(vault, JSONObject().put("kind", "file").put("title", name.take(120)).put("name", name.takeLast(160))
                            .put("type", contentResolver.getType(uri) ?: "application/octet-stream").put("size", bytes.size)
                            .put("folder", into.ifEmpty { null }), bytes)
                        done++
                    }
                }
            }
        } catch (error: Exception) {
            // What was already stored shows up, so nobody sends it twice.
            if (error !is kotlinx.coroutines.CancellationException && done > 0) runCatching { refresh() }
            throw error
        }
        refresh()
        val saved = if (done == 1) "Guardado na Arca." else "$done arquivos guardados."
        say((listOf(saved).filter { done > 0 } + skipped.take(3)).joinToString(" "))
    }

    private suspend fun send(vault: SecretKey, meta: JSONObject, bytes: ByteArray) {
        val id = UUID.randomUUID().toString()
        val (sealedMeta, sealed) = withContext(Dispatchers.Default) {
            ArcaCrypto.sealMeta(vault, id, meta.toString()) to ArcaCrypto.sealBody(vault, id, bytes)
        }
        requireNotNull(access).post("/api/rhea/arca?key=$id", sealed, account() + ("X-Arca-Meta" to sealedMeta))
    }

    private fun store(meta: JSONObject, bytes: ByteArray, replaces: String? = null) = work("Cifrando e guardando…") {
        send(key ?: return@work, meta, bytes)
        if (replaces != null) {
            try {
                requireNotNull(access).send("DELETE", "/api/rhea/arca?item=${Uri.encode(replaces)}", extras = account())
            } catch (error: NativeApiError) {
                // Already removed on another device.
                if (error.status != 404) throw error
            }
        }
        refresh()
        say("Guardado na Arca.")
    }

    private suspend fun refresh() {
        val vault = key ?: return
        val list = read(vault, fetch())
        if (key !== vault) return
        entries = list
        render()
    }

    private fun open(entry: Entry) = work("Decifrando…") {
        val vault = key ?: return@work
        val raw = requireNotNull(access).bytes("/api/rhea/arca?item=${Uri.encode(entry.item.id)}",
            limit = ArcaCrypto.MAX_ITEM_BYTES + 64)
        val bytes = withContext(Dispatchers.Default) {
            try {
                ArcaCrypto.openBody(vault, entry.item.key, raw.bytes)
            } catch (error: java.security.GeneralSecurityException) {
                throw IOException("Este item não pôde ser decifrado.")
            }
        }
        if (key === vault) present(entry, bytes)
    }

    private fun present(entry: Entry, bytes: ByteArray) {
        val readable = bytes.size <= 200_000 && (entry.kind == "text" || TEXT_NAME.containsMatchIn(entry.name))
        val builder = AlertDialog.Builder(this).setTitle(entry.title)
        val edit = alphaButton(if (entry.kind == "text") "Editar" else "Renomear") { editEntry(entry, bytes) }
        if (readable) {
            builder.setView(ScrollView(this).apply {
                addView(form(alphaText(String(bytes, Charsets.UTF_8), 15).apply {
                    typeface = resources.getFont(R.font.plex_mono)
                }, edit))
            })
            builder.setPositiveButton("Copiar") { _, _ -> copy(String(bytes, Charsets.UTF_8)) }
        } else {
            builder.setMessage("Arquivo decifrado neste aparelho.")
            builder.setView(form(edit))
            builder.setPositiveButton("Salvar cópia") { _, _ -> pickSave(entry, bytes) }
        }
        builder.setNegativeButton("Fechar", null).setNeutralButton("Excluir") { _, _ -> confirmDelete(entry) }
        show(builder)
    }

    @Suppress("DEPRECATION")
    private fun pickSave(entry: Entry, bytes: ByteArray) {
        pendingSave = bytes
        picking = true
        startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = entry.type.ifEmpty { "application/octet-stream" }
            putExtra(Intent.EXTRA_TITLE, cleanDocumentName(entry.name.ifEmpty { entry.title + ".txt" }))
        }, SAVE)
    }

    private fun save(uri: Uri, bytes: ByteArray) {
        scope.launch {
            val saved = withContext(Dispatchers.IO) {
                runCatching { contentResolver.openOutputStream(uri, "wt")!!.use { it.write(bytes) } }.isSuccess
            }
            say(if (saved) "Cópia salva, sem cifra, no local escolhido." else "Não foi possível salvar a cópia.")
        }
    }

    private fun copy(value: String) {
        val clip = ClipData.newPlainText("Arca", value)
        if (Build.VERSION.SDK_INT >= 33) {
            clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
        }
        (getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(clip)
        say("Copiado.")
    }

    private fun confirmDelete(entry: Entry) {
        show(AlertDialog.Builder(this).setTitle("Excluir “${entry.title}”?")
            .setMessage("O item cifrado vai para a lixeira do Drive.")
            .setNegativeButton("Cancelar", null).setPositiveButton("Excluir") { _, _ ->
                work("Excluindo…") {
                    requireNotNull(access).send("DELETE", "/api/rhea/arca?item=${Uri.encode(entry.item.id)}", extras = account())
                    if (entry.kind == "folder" && folder == entry.uid) folder = entry.folder
                    refresh()
                }
            })
    }

    private fun changePassword() {
        val current = password("Senha atual ou código")
        val first = password("Nova senha")
        val again = password("Repita a nova senha")
        val built = show(AlertDialog.Builder(this).setTitle("Trocar a senha").setView(form(current, first, again))
            .setNegativeButton("Cancelar", null).setPositiveButton("Trocar", null))
        built.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val problem = ArcaCrypto.passwordProblem(first.text.toString(), again.text.toString())
            if (problem != null) {
                first.error = problem
                return@setOnClickListener
            }
            val secret = current.text.toString()
            val replacement = first.text.toString()
            built.dismiss()
            rewrite("Trocando a senha…") { header ->
                ArcaCrypto.changePassword(header, secret, replacement) to "Senha trocada."
            }
        }
    }

    private fun renewCode() {
        val current: EditText = password("Senha atual")
        val built = show(AlertDialog.Builder(this).setTitle("Gerar novo código de recuperação")
            .setMessage("O código anterior deixa de funcionar.").setView(form(current))
            .setNegativeButton("Cancelar", null).setPositiveButton("Gerar", null))
        built.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            val secret = current.text.toString()
            built.dismiss()
            rewrite("Gerando o código…") { header ->
                val (next, code) = ArcaCrypto.renewRecovery(header, secret)
                recovery = code
                next to ""
            }
        }
    }

    /** Replaces one slot of the vault header, against the revision currently on Drive. */
    private fun rewrite(label: String, change: (ArcaCrypto.Header) -> Pair<ArcaCrypto.Header, String>) = work(label) {
        val header = fetch().header ?: return@work
        val (next, done) = try {
            withContext(Dispatchers.Default) { change(header) }
        } catch (error: RuntimeException) {
            say(error.message ?: "A operação não foi concluída.")
            return@work
        }
        try {
            requireNotNull(access).send("PUT", "/api/rhea/arca?vault", json(next), account())
        } catch (error: IOException) {
            recovery = ""
            throw error
        }
        fetch()
        if (recovery.isNotEmpty()) {
            stage = Stage.RECOVERY
            render()
        }
        say(done)
    }

    private companion object {
        const val IDLE = 10 * 60_000L
        const val ADD = 301
        const val SAVE = 302
        val TONES = listOf("#2f5bc0", "#8a4a12", "#27753c", "#66409a", "#a81f3a", "#0b6b63", "#74601c", "#12698f", "#41607a")
            .map(Color::parseColor)
        val TEXT_NAME = Regex("\\.(txt|md|key|pem|pub|asc|json|env|ini|conf|yaml|yml|csv|log)$", RegexOption.IGNORE_CASE)
    }
}
