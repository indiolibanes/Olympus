package org.rhea.workspace

import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.content.Context
import android.widget.LinearLayout
import android.widget.FrameLayout
import android.view.Gravity
import android.content.res.ColorStateList
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.widget.ProgressBar
import android.widget.TextView
import java.text.NumberFormat
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class ShaftMigrationActivity : Activity() {
    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private lateinit var session: ShaftSession
    private var backCallback: OnBackInvokedCallback? = null
    private val numbers = NumberFormat.getIntegerInstance(Locale.forLanguageTag("pt-BR"))
    private val preferences by lazy { getSharedPreferences("shaft", Context.MODE_PRIVATE) }
    private val grants = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION

    private lateinit var accessLabel: TextView
    private lateinit var accessTitle: TextView
    private lateinit var accessMark: TextView
    private lateinit var accessSpinner: ProgressBar
    private lateinit var accessPanel: LinearLayout
    private lateinit var notificationLabel: TextView
    private lateinit var notificationAction: TextView
    private lateinit var status: TextView
    private lateinit var progress: LibraryProgress
    private lateinit var duplicates: TextView
    private lateinit var primary: TextView
    private lateinit var preview: TextView
    private lateinit var rename: TextView
    private lateinit var secondary: TextView
    private lateinit var alternate: TextView

    private var tree: Uri? = null
    private var folderAuthorized = false
    private var selecting = false
    private var verifyingAccess = false
    private var accessMessage = NO_FOLDER
    private var notificationsAsked = false
    override fun onCreate(savedInstanceState: Bundle?) {
        if (intent.getBooleanExtra("iris-theme", false)) setTheme(R.style.RheaAlphaIris)
        super.onCreate(savedInstanceState)
        selecting = savedInstanceState?.getBoolean("folder-picker-open") == true
        notificationsAsked = preferences.getBoolean("progress-notifications-asked", false)
        session = ShaftSession.get(applicationContext)
        if (Build.VERSION.SDK_INT >= 33) {
            backCallback = OnBackInvokedCallback(::leave)
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                requireNotNull(backCallback))
        }
        val content = alphaRoot()
        alphaBack(content, ::leave)
        val heading = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
        heading.addView(BrandMarkView(this, BrandMark.PIXIV), LinearLayout.LayoutParams(alphaDp(52), alphaDp(52)).apply {
            marginEnd = alphaDp(14)
        })
        heading.addView(alphaTitle("Biblioteca local").apply { setTextSize(30f) })
        content.alphaAdd(heading, 14)
        content.alphaAdd(alphaText("Selecione a pasta com imagens do Shaft, Pixiv ou Íris. Primeiro resolva as cópias repetidas, depois organize por artista e compare com o Drive. Nada é excluído sem você escolher.", 15, alphaSkin().muted), 8)
        content.alphaAdd(accessCard(), 16)
        progress = LibraryProgress(this)
        content.alphaAdd(progress.view, 12)
        status = alphaText("", 16).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
        content.alphaAdd(status, 18)
        duplicates = alphaButton("", action = ::showDuplicates)
        content.alphaAdd(duplicates, 16)
        primary = alphaButton("", primary = true) {}
        content.alphaAdd(primary, 16)
        preview = alphaButton("Ver prévia por artista", action = ::showPreview)
        content.alphaAdd(preview, 8)
        rename = alphaButton("Renomear no local", action = ::confirmRename)
        content.alphaAdd(rename, 8)
        secondary = alphaButton("") {}
        content.alphaAdd(secondary, 8)
        alternate = alphaButton("") {}
        content.alphaAdd(alternate, 8)
        content.alphaAdd(alphaButton("Comparar com o Drive", action = ::compareWithDrive), 8)
        notificationLabel = alphaText("", 13, alphaSkin().muted).apply {
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        content.alphaAdd(notificationLabel, 20)
        notificationAction = alphaButton("Ativar notificações de progresso", action = ::requestProgressNotifications)
        content.alphaAdd(notificationAction, 6)
        refreshNotifications()
        tree = (preferences.getString("folder", null) ?: preferences.getString("pictures", null))?.let(Uri::parse)
        uiScope.launch {
            session.state.collect { current ->
                if (current.stage == null && current.leaveAfterPause) {
                    Toast.makeText(this@ShaftMigrationActivity, current.notice, Toast.LENGTH_LONG).show()
                    session.acknowledgeLeave()
                    finish()
                } else render(current)
            }
        }
        if (selecting) {
            accessMessage = "Aguardando a seleção e autorização da pasta no Android…"
            render(session.state.value)
        } else restoreAccess()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("folder-picker-open", selecting)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        if (::notificationLabel.isInitialized) refreshNotifications()
    }

    private fun leave() {
        if (session.state.value.stage !in setOf(ShaftStage.MOVING, ShaftStage.RENAMING, ShaftStage.DELETING)) {
            finish()
            return
        }
        AlertDialog.Builder(this).setTitle("Voltar à biblioteca?")
            .setMessage("A organização pode continuar em segundo plano. Ao pausar, o Olympus termina o arquivo atual antes de sair.")
            .setNegativeButton("Continuar em segundo plano") { _, _ -> finish() }
            .setPositiveButton("Pausar e sair") { _, _ -> session.pause(leave = true) }
            .show()
    }

    @Deprecated("Kept while the app targets the activity-based back callback.")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        leave()
    }

    private fun showDuplicates() {
        startActivity(Intent(this, ShaftDuplicatesActivity::class.java))
    }

    /** Copies are best settled on the phone first, so the Drive only sees what stays. */
    private fun compareWithDrive() {
        val compare = { startActivity(Intent(this, NativeDriveActivity::class.java).putExtra(NativeDriveActivity.EXTRA_COMPARE, true)) }
        val sets = session.state.value.scan?.duplicates?.size ?: 0
        if (sets == 0) return compare()
        AlertDialog.Builder(this).setTitle("Resolver as cópias antes?")
            .setMessage("Ainda há ${counted(sets, "imagem repetida", "imagens repetidas")} neste aparelho.")
            .setPositiveButton("Ver duplicados") { _, _ -> showDuplicates() }
            .setNegativeButton("Comparar mesmo assim") { _, _ -> compare() }
            .show()
    }

    private fun showPreview() {
        val folders = previewFolders(session.state.value.scan?.entries.orEmpty())
        if (folders.isEmpty()) return
        val labels = folders.map { (folder, files) -> "$folder · ${images(files.size)}" }
        AlertDialog.Builder(this).setTitle("Prévia por artista")
            .setItems(labels.toTypedArray()) { _, index ->
                val (folder, files) = folders[index]
                AlertDialog.Builder(this).setTitle(folder)
                    .setItems(files.toTypedArray(), null)
                    .setPositiveButton("Voltar à lista") { _, _ -> showPreview() }
                    .show()
            }
            .setNegativeButton("Fechar", null)
            .show()
    }

    private fun confirmRename() {
        val count = session.state.value.scan?.ready?.count { it.name != it.targetName } ?: 0
        if (count == 0) return
        AlertDialog.Builder(this).setTitle("Renomear ${images(count)}?")
            .setMessage("Somente os nomes confirmados pelo Pixiv serão alterados dentro da pasta de origem. Nenhum arquivo será excluído ou enviado. Ainda não há desfazer automático.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Renomear") { _, _ -> tree?.let(session::rename) }
            .show()
    }

    private fun confirmMove() {
        val scan = session.state.value.scan ?: return
        val ready = scan.ready
        val folders = previewFolders(ready).size
        AlertDialog.Builder(this).setTitle("Mover ${images(ready.size)}?")
            .setMessage("Origem: ${scan.sourceLabel}. Destino: ${scan.destinationLabel}, em ${counted(folders, "pasta", "pastas")} de artista. " +
                "Os nomes confirmados também serão ajustados. Ainda não há desfazer automático.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Mover") { _, _ -> tree?.let(session::move) }
            .show()
    }

    /** The answer to "did it work?": a spinner while it is checked, then a clear yes or no. */
    private fun accessCard(): View {
        accessMark = alphaText("", 22, weight = true).apply {
            gravity = Gravity.CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        accessSpinner = ProgressBar(this).apply { indeterminateTintList = ColorStateList.valueOf(alphaSkin().accent) }
        accessTitle = alphaText("", 17, weight = true)
        accessLabel = alphaText(accessMessage, 13, alphaSkin().muted)
        accessPanel = alphaPanel(14).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            addView(FrameLayout(this@ShaftMigrationActivity).apply {
                addView(accessMark, FrameLayout.LayoutParams(-1, -1))
                addView(accessSpinner, FrameLayout.LayoutParams(-1, -1))
            }, LinearLayout.LayoutParams(alphaDp(44), alphaDp(44)).apply { marginEnd = alphaDp(14) })
            addView(LinearLayout(this@ShaftMigrationActivity).apply {
                orientation = LinearLayout.VERTICAL
                addView(accessTitle)
                alphaAdd(accessLabel, 3)
            }, LinearLayout.LayoutParams(0, -2, 1f))
        }
        return accessPanel
    }

    private fun renderAccess(state: ShaftScreenState, valid: Boolean, waiting: Boolean) {
        val refused = state.permissionLost || (!valid && !waiting && accessMessage != NO_FOLDER)
        val color = when {
            waiting -> alphaSkin().accent
            refused -> FAILURE
            valid -> SUCCESS
            else -> alphaSkin().muted
        }
        accessTitle.text = when {
            waiting -> if (selecting) "Aguardando a sua escolha" else "Conferindo a pasta…"
            refused -> "Pasta não autorizada"
            !valid -> "Nenhuma pasta escolhida"
            state.stage != null -> "Pasta autorizada · lendo"
            state.scan != null -> "Pasta lida: ${images(state.scan.entries.size)}"
            else -> "Pasta autorizada"
        }
        accessTitle.setTextColor(color)
        val folder = tree?.takeIf { valid }?.let {
            runCatching { DocumentsContract.getTreeDocumentId(it).substringAfter(':') }.getOrNull()
        }?.takeIf { it.isNotEmpty() }
        accessLabel.text = when {
            state.permissionLost && folderAuthorized && !waiting -> "Acesso recusado ou revogado. Selecione a pasta novamente."
            folder != null && accessMessage == FolderAccess.SAVED.message -> "$folder\n$accessMessage"
            else -> accessMessage
        }
        accessSpinner.visibility = if (waiting || (valid && state.stage != null)) View.VISIBLE else View.GONE
        accessMark.visibility = if (accessSpinner.visibility == View.VISIBLE) View.GONE else View.VISIBLE
        accessMark.text = if (refused) "✕" else if (valid) "✓" else "＋"
        accessMark.setTextColor(color)
        accessPanel.background = alphaBackground(alphaSkin().card, AlphaShape.SURFACE, color)
    }

    private fun hasSavedGrant(uri: Uri): Boolean =
        contentResolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission && it.isWritePermission }

    private fun restoreAccess() {
        val saved = tree ?: return
        verifyingAccess = true
        accessMessage = "Verificando a autorização salva da pasta…"
        render(session.state.value)
        uiScope.launch {
            val valid = withContext(Dispatchers.IO) { runCatching { hasSavedGrant(saved) }.getOrDefault(false) }
            verifyingAccess = false
            folderAuthorized = valid
            accessMessage = if (valid) FolderAccess.SAVED.message
                else "O acesso salvo expirou ou foi revogado. Selecione e autorize a pasta novamente."
            if (valid) {
                val current = session.state.value
                if (current.stage == null && current.scan == null && current.notice.isBlank()) session.check(saved)
            }
            render(session.state.value)
        }
    }

    @Suppress("DEPRECATION")
    private fun selectFolder() {
        if (selecting || verifyingAccess || session.state.value.stage != null) return
        selecting = true
        accessMessage = "Aguardando a seleção e autorização da pasta no Android…"
        render(session.state.value)
        val select = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(grants or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            tree?.let { previous -> putExtra(DocumentsContract.EXTRA_INITIAL_URI, previous) }
        }
        try {
            startActivityForResult(select, 101)
        } catch (_: ActivityNotFoundException) {
            selecting = false
            accessMessage = "O seletor de pastas do Android está indisponível."
            render(session.state.value)
        }
    }

    @Deprecated("Receives the result of the Android storage picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 101) return
        selecting = false
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) {
            accessMessage = if (resultCode == RESULT_OK) "Nenhuma pasta foi concedida pelo Android."
                else "Seleção cancelada. Nenhuma nova pasta foi autorizada."
            val previous = tree
            if (previous != null) {
                // A recreated activity may have lost its in-memory permission state.
                val canceled = accessMessage
                verifyingAccess = true
                render(session.state.value)
                uiScope.launch {
                    folderAuthorized = withContext(Dispatchers.IO) { runCatching { hasSavedGrant(previous) }.getOrDefault(false) }
                    verifyingAccess = false
                    accessMessage = canceled + if (folderAuthorized) " A pasta anterior continua autorizada e salva." else ""
                    render(session.state.value)
                }
            } else {
                if (folderAuthorized) accessMessage += " A pasta anterior continua autorizada e salva."
                render(session.state.value)
            }
            return
        }
        val flags = data?.flags ?: 0
        val read = flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0
        val write = flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0
        val previous = tree
        verifyingAccess = true
        accessMessage = "Pasta selecionada. Verificando se leitura e gravação foram autorizadas e salvas…"
        render(session.state.value)
        uiScope.launch {
            val result = withContext(Dispatchers.IO) {
                if (!read || !write) FolderAccess.evaluate(read, write, false, false)
                else try {
                    // Validate the tree before persisting an actual scoped read/write grant.
                    ShaftStorage(applicationContext, uri)
                    contentResolver.takePersistableUriPermission(uri, grants)
                    val persisted = hasSavedGrant(uri)
                    val saved = persisted && preferences.edit().putString("folder", uri.toString()).remove("pictures").commit()
                    if (saved && previous != null && previous != uri) {
                        runCatching { contentResolver.releasePersistableUriPermission(previous, grants) }
                    }
                    FolderAccess.evaluate(read, write, persisted, saved)
                } catch (_: SecurityException) {
                    FolderAccess.NOT_PERSISTED
                } catch (_: IllegalArgumentException) {
                    FolderAccess.NOT_PERSISTED
                } catch (_: RuntimeException) {
                    FolderAccess.NOT_SAVED
                }
            }
            if (result == FolderAccess.SAVED) {
                verifyingAccess = false
                tree = uri
                folderAuthorized = true
                accessMessage = result.message
                session.resetSelection()
                Toast.makeText(this@ShaftMigrationActivity, "✓ Pasta autorizada. Lendo as imagens…", Toast.LENGTH_SHORT).show()
                render(session.state.value)
                session.check(uri)
            } else {
                folderAuthorized = previous != null && withContext(Dispatchers.IO) {
                    runCatching { hasSavedGrant(previous) }.getOrDefault(false)
                }
                verifyingAccess = false
                accessMessage = result.message + if (folderAuthorized) " A pasta anterior continua autorizada e salva." else ""
                Toast.makeText(this@ShaftMigrationActivity, "✕ A pasta não foi autorizada.", Toast.LENGTH_LONG).show()
            }
            render(session.state.value)
        }
    }

    private fun refreshNotifications() {
        val enabled = getSystemService(NotificationManager::class.java).areNotificationsEnabled()
        notificationLabel.text = if (enabled) "Notificações de progresso: ativadas."
            else "Notificações de progresso: desativadas. A leitura funciona; ative para acompanhar em segundo plano."
        notificationAction.visibility = if (enabled) View.GONE else View.VISIBLE
    }

    private fun requestProgressNotifications() {
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            (!notificationsAsked || shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS))) {
            notificationsAsked = true
            preferences.edit().putBoolean("progress-notifications-asked", true).apply()
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 205)
        } else {
            try {
                startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            } catch (_: ActivityNotFoundException) {
                notificationLabel.text = "Abra as configurações do Android para ativar as notificações."
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 205) refreshNotifications()
    }

    private fun render(state: ShaftScreenState) {
        val busy = state.stage != null
        val valid = folderAuthorized && !state.permissionLost
        val waiting = verifyingAccess || selecting
        renderAccess(state, valid, waiting)
        if (busy || verifyingAccess) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            renderProgress(state)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            progress.hide()
        }
        val result = state.scan?.takeIf { valid && !waiting && it.treeUri == tree?.toString() }
        val ready = result?.ready?.size ?: 0
        val pending = result?.entries?.count { it.disposition == ShaftDisposition.PENDING } ?: 0
        val renames = result?.ready?.count { it.name != it.targetName } ?: 0
        val uncertainPages = result?.entries?.count { it.disposition == ShaftDisposition.PAGE_UNCERTAIN } ?: 0
        val redundant = result?.entries?.count { it.disposition == ShaftDisposition.DUPLICATE } ?: 0
        val unknownPages = result?.ready?.count { it.pageUnknown } ?: 0
        val remaining = (result?.entries?.size ?: 0) - ready - pending - uncertainPages - redundant
        status.text = listOfNotNull(
            if (!valid && !waiting && !busy) "Escolha qualquer pasta disponível no seletor do Android. Somente os IDs das obras são consultados no Pixiv." else null,
            result?.let { if (it.entries.isEmpty()) "Leitura concluída. Nenhuma imagem compatível foi encontrada na pasta." else if (it.pause != null) "Prévia parcial. Nenhum arquivo foi movido ou renomeado nesta leitura." else "Prévia concluída. Nenhum arquivo foi movido ou renomeado nesta leitura." },
            result?.let { "Origem: ${it.sourceLabel}\nDestino: ${it.destinationLabel}/Artista (ID)" },
            result?.let {
                "${numbers.format(ready)} de ${images(it.entries.size)} " +
                    if (ready == 1) "pronta para mover." else "prontas para mover."
            },
            result?.ready?.takeIf { ready > 0 }?.let { entries ->
                val folders = entries.mapNotNull(ShaftEntry::folder).distinct()
                "${counted(folders.size, "artista", "artistas")}. Exemplo: ${folders.take(3).joinToString()}."
            },
            if (pending > 0) {
                "${images(pending)} ${if (pending == 1) "aguarda" else "aguardam"} consulta de autoria ou metadados."
            } else null,
            if (renames > 0) "${images(renames)} com novo nome confirmado." else null,
            if (uncertainPages > 0) "${images(uncertainPages)} sem página ou título verificável; mantidas na origem." else null,
            if (remaining > 0) {
                val causes = result?.entries.orEmpty().groupingBy { it.disposition }.eachCount()
                fun cause(kind: ShaftDisposition, text: String) = causes[kind]?.let { "• ${numbers.format(it)} $text" }
                (listOf("${images(remaining)} ${if (remaining == 1) "fica" else "ficam"} na origem:") + listOfNotNull(
                    cause(ShaftDisposition.NO_ID, "sem ID do Pixiv no nome"),
                    cause(ShaftDisposition.UNAVAILABLE, "de obras que o Pixiv não mostra (apagadas ou privadas)"),
                    cause(ShaftDisposition.AMBIGUOUS, "com artista ou pasta em dúvida"),
                    cause(ShaftDisposition.COLLISION, "com nome já ocupado no destino"),
                )).joinToString("\n")
            } else null,
            if (unknownPages > 0) "${images(unknownPages)} sem página identificada vão para a pasta do artista com o nome original." else null,
            if (redundant > 0) "${counted(redundant, "cópia idêntica", "cópias idênticas")} fora das pastas de artista. Compare antes de mover." else null,
            result?.pause,
            state.notice.takeIf(String::isNotBlank),
        ).joinToString("\n\n")
        status.visibility = if (status.text.isEmpty()) View.GONE else View.VISIBLE

        when {
            state.stage == ShaftStage.CHECKING -> action(primary, "Pausar consulta") { session.pause() }
            state.stage == ShaftStage.MOVING -> action(primary, "Pausar movimentação") { session.pause() }
            state.stage == ShaftStage.RENAMING -> action(primary, "Pausar renomeação") { session.pause() }
            state.stage == ShaftStage.DELETING -> action(primary, "Pausar exclusão") { session.pause() }
            waiting -> action(primary, if (selecting) "Aguardando seleção…" else "Verificando acesso…") {}
            !valid -> action(primary, "Selecionar pasta", ::selectFolder)
            ready > 0 -> action(primary, "Mover ${images(ready)}", ::confirmMove)
            pending > 0 -> action(primary, "Retomar consultas") { tree?.let(session::check) }
            else -> action(primary, "Verificar a pasta") { tree?.let(session::check) }
        }
        primary.alphaEnabled(!state.pausing && !waiting)
        val sets = result?.duplicates?.size ?: 0
        action(duplicates, if (!busy && !waiting && sets > 0) "Comparar e apagar duplicados ($sets)" else null, ::showDuplicates)
        preview.visibility = if (!busy && !waiting && ready > 0) View.VISIBLE else View.GONE
        action(rename, if (!busy && !waiting && renames > 0) "Renomear ${images(renames)} no local" else null, ::confirmRename)
        action(secondary, if (!busy && !waiting && ready > 0 && pending > 0) "Retomar consultas" else null) {
            tree?.let(session::check)
        }
        action(alternate, if (!busy && !waiting && valid) "Trocar pasta" else null, ::selectFolder)
    }

    private fun renderProgress(state: ShaftScreenState) {
        if (verifyingAccess) {
            progress.show("Conferindo o acesso", "Verificando permissões da pasta…", null)
            return
        }
        val scanning = state.stage == ShaftStage.CHECKING
        val name = if (!scanning) when (state.stage) {
            ShaftStage.RENAMING -> "Renomeando"
            ShaftStage.DELETING -> "Excluindo cópias"
            else -> "Movendo para os artistas"
        } else when (state.phase) {
            ShaftScanPhase.READING -> "Lendo a pasta"
            ShaftScanPhase.INDEXING -> "Mapeando artistas"
            ShaftScanPhase.METADATA -> "Consultando o Pixiv"
            ShaftScanPhase.COMPARING -> "Comparando arquivos"
            ShaftScanPhase.PAGES -> "Identificando páginas"
            ShaftScanPhase.PLANNING -> "Montando a prévia"
        }
        progress.show(name, progressMessage(state),
            if (state.total > 0) state.done.toFloat() / state.total else null,
            if (scanning) state.phase.ordinal else 0, if (scanning) ShaftScanPhase.entries.size else 0)
    }

    private fun progressMessage(state: ShaftScreenState): String {
        val checking = state.stage == ShaftStage.CHECKING
        if (state.pausing) {
            return if (checking) "Pausando após a consulta atual…" else "Pausando após o arquivo atual…"
        }
        if (state.stage == ShaftStage.DELETING && state.total > 0) {
            return "Cópias conferidas e excluídas: ${numbers.format(state.done)} de ${numbers.format(state.total)}"
        }
        if (checking) {
            val found = state.found?.let { "${images(it)} encontradas. " }.orEmpty()
            return found + when (state.phase) {
                ShaftScanPhase.READING -> "Lendo os arquivos da pasta selecionada…"
                ShaftScanPhase.INDEXING -> "Verificando pastas de artistas e nomes existentes…"
                ShaftScanPhase.METADATA -> if (state.total > 0) "Consultando obras no Pixiv: ${numbers.format(state.done)} de ${numbers.format(state.total)}" else "Preparando a consulta de autoria e metadados…"
                ShaftScanPhase.COMPARING -> "Comparando arquivos iguais…"
                ShaftScanPhase.PAGES -> if (state.total > 0) "Identificando páginas: ${numbers.format(state.done)} de ${numbers.format(state.total)} obras" else "Identificando as páginas das obras…"
                ShaftScanPhase.PLANNING -> "Montando a prévia por artista…"
            }
        }
        if (state.total == 0) {
            return when (state.stage) {
                ShaftStage.CHECKING -> "Lendo a pasta selecionada…"
                ShaftStage.RENAMING -> "Preparando a renomeação…"
                ShaftStage.DELETING -> "Conferindo as cópias que ficam…"
                else -> "Preparando a movimentação…"
            }
        }
        val label = if (checking) "Obras consultadas" else "Arquivos processados"
        return "$label: ${numbers.format(state.done)} de ${numbers.format(state.total)}"
    }

    private fun action(button: TextView, title: String?, callback: () -> Unit) {
        button.visibility = if (title == null) View.GONE else View.VISIBLE
        button.text = title.orEmpty()
        button.alphaEnabled(true)
        button.setOnClickListener { callback() }
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= 33) {
            backCallback?.let(onBackInvokedDispatcher::unregisterOnBackInvokedCallback)
        }
        uiScope.cancel()
        super.onDestroy()
    }

    private companion object {
        const val NO_FOLDER = "Toque em Selecionar pasta para começar."
        val SUCCESS = 0xFF5FD49A.toInt()
        val FAILURE = 0xFFFF8A80.toInt()
    }
}
