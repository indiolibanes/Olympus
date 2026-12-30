package org.rhea.workspace

import android.app.AlertDialog
import android.content.Intent
import android.content.res.ColorStateList
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import android.widget.CheckBox
import android.widget.LinearLayout
import java.io.IOException
import java.net.URI
import kotlinx.coroutines.delay

class IrisMetadataActivity : ModuleScreen() {
    private var catalog: IrisMetadataCatalog? = null
    private lateinit var drive: NativeDrive
    private lateinit var library: IrisDrive
    private lateinit var content: LinearLayout
    private var trail = emptyList<DriveItem>()
    private var folders = emptyList<DriveItem>()
    private var review: IrisMetadataReview? = null
    private var examining = false
    private var page = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.IRIS, "Revisar nomes e metadados", "Pixiv e Danbooru no acervo do Drive")
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 12)
        render()
        loadLibrary()
    }

    private var disconnected = false

    private fun loadLibrary(start: Boolean = true) = work("Localizando o acervo Illusts…") {
        drive = NativeDrive(applicationContext, requireNotNull(workspace))
        library = IrisDrive(drive)
        disconnected = false
        val found = try {
            library.metadataCatalog().also { if (it.account.isBlank()) throw DriveNotConnected() }
        } catch (error: DriveNotConnected) {
            // Only a missing connection is answered by the Drive screen; other failures stay here.
            disconnected = true
            throw error
        }
        catalog = found
        showFolders(emptyList(), listOfNotNull(found.branches["Shaft"], found.branches["Danbooru"]))
        // Opening the screen is the request: the loose files are searched straight away.
        if (start) runReview("Buscando e comparando os metadados", ::looseTargets)
    }

    private suspend fun looseTargets() =
        library.metadataLooseTargets(requireNotNull(catalog)) { say("Lendo $it…") }

    private fun reviewLoose() = search("Buscando e comparando os metadados", ::looseTargets)

    private fun reviewArtists() {
        val source = catalog ?: return
        search("Revisando as pastas dos artistas") {
            listOfNotNull(source.branches["Shaft"], source.branches["Danbooru"]).flatMap { root ->
                library.metadataTargets(source, root, "Illusts/${root.name}") { say("Lendo $it…") }
            }.filter { isGenericName(it.file.name) }
        }
    }

    override fun onResume() {
        super.onResume()
        // Coming back from connecting the Drive goes straight on to the search.
        if (catalog == null && !busy) loadLibrary()
    }

    private fun open(path: List<DriveItem>) {
        if (busy) return
        val next = path.lastOrNull() ?: return loadLibrary(start = false)
        work("Lendo a pasta…") {
            val children = library.metadataChildren(next)
            val permitted = catalog?.branches?.filterKeys { it.startsWith("Shaft/") }?.values?.map(DriveItem::id).orEmpty()
            showFolders(path, if (next.id == catalog?.branches?.get("Shaft")?.id) children.filter { it.id in permitted } else children)
        }
    }

    private fun showFolders(path: List<DriveItem>, children: List<DriveItem>) {
        trail = path
        folders = children
        review = null
        page = 0
        render()
    }

    private val currentPath get() = (listOf("Illusts") + trail.map(DriveItem::name)).joinToString("/")

    private fun examine() {
        val current = trail.lastOrNull() ?: return
        val source = catalog ?: return
        search("Preparando a revisão") {
            library.metadataTargets(source, current, currentPath) { say("Lendo $it…") }
        }
    }

    /** Continues the review on screen, or starts one over [targets]. */
    private fun search(label: String, targets: (suspend () -> List<IrisMetadataTarget>)? = null) {
        if (catalog == null || busy) return
        if (targets != null) review = null
        work("$label…") { runReview(label, targets) }
    }

    private suspend fun runReview(label: String, targets: (suspend () -> List<IrisMetadataTarget>)?) {
        val source = catalog ?: return
        examining = true
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        render()
        try {
            val scan = review ?: IrisMetadataReview(requireNotNull(targets)(),
                drive.irisMetadata(source, library)).also { review = it }
            var first = true
            val notice = scan.examine({
                if (!first) delay(1_100)
                first = false
            }) { done, total -> say("$label · $done de $total") }
            say(notice ?: "Revisão concluída.")
            page = 0
        } finally {
            examining = false
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (!isDestroyed) render()
        }
    }

    private fun confirm(scan: IrisMetadataReview) {
        if (busy) return
        val chosen = scan.selected.toSet()
        if (chosen.isEmpty()) { say("Selecione ao menos uma proposta."); return }
        AlertDialog.Builder(this)
            .setTitle("Aplicar alterações?")
            .setMessage("A Íris vai aplicar as propostas de nome e descrição aos ${chosen.size} arquivos selecionados no Drive. " +
                "${scan.rows.count { it.target.file.id in chosen && it.owner != null }} deles vão para a pasta do artista.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Aplicar") { _, _ ->
                work("Aplicando alterações…") {
                    val previous = scan.rows.count { it.status == IrisMetadataStatus.UPDATED }
                    try {
                        scan.apply(chosen) { done, total -> say("Atualizando · $done de $total") }
                        val updated = scan.rows.count { it.status == IrisMetadataStatus.UPDATED } - previous
                        say("$updated de ${chosen.size} arquivos atualizados.")
                    } finally { if (!isDestroyed) render() }
                }
            }.show()
    }

    private fun render() {
        content.removeAllViews()
        if (examining) {
            content.alphaAdd(alphaButton("Pausar e ver o que já achei") { say("Revisão pausada."); cancelWork() })
            return
        }
        if (catalog == null) {
            if (disconnected) content.alphaAdd(alphaButton("Conectar o Google Drive", primary = true) {
                startActivity(Intent(this, NativeDriveActivity::class.java))
            })
            content.alphaAdd(alphaButton("Tentar de novo", primary = !disconnected, action = { loadLibrary() }), 8)
            return
        }
        val scan = review
        if (scan == null) {
            if (trail.isEmpty()) {
                content.alphaAdd(alphaButton("Buscar nos arquivos soltos", primary = true, action = ::reviewLoose))
                content.alphaAdd(alphaButton("Buscar nas pastas dos artistas", action = ::reviewArtists), 8)
                content.alphaAdd(alphaText("Ou escolha uma pasta:", 14), 12)
            }
            content.alphaAdd(alphaText(currentPath, 16, weight = true), 8)
            if (trail.isNotEmpty()) {
                content.alphaAdd(alphaButton("Revisar pasta e subpastas", primary = true, action = ::examine), 10)
                content.alphaAdd(alphaButton("Pasta anterior") { open(trail.dropLast(1)) }, 6)
            }
            if (folders.isEmpty()) content.alphaAdd(alphaText("Nenhuma subpasta encontrada.", 14), 10)
            paged(folders) { folder -> content.alphaAdd(alphaButton(folder.name) { open(trail + folder) }, 8) }
            return
        }
        val ready = scan.rows.count { it.status == IrisMetadataStatus.READY }
        val pending = scan.rows.count { it.status == IrisMetadataStatus.PENDING ||
            it.status == IrisMetadataStatus.UPDATED && it.reason.isNotBlank() }
        val updated = scan.rows.count { it.status == IrisMetadataStatus.UPDATED }
        val current = scan.rows.count { it.status == IrisMetadataStatus.CURRENT }
        content.alphaAdd(alphaText("$ready com proposta · $pending pendentes · $updated atualizados · $current em dia", 14), 8)
        if (!scan.complete) content.alphaAdd(alphaButton("Continuar revisão") { search("Continuando a revisão") }, 10)
        if (ready > 0) content.alphaAdd(alphaButton("Aplicar aos selecionados", primary = true) { confirm(scan) }, 10)
        if (scan.complete) content.alphaAdd(alphaButton("Buscar também nas pastas dos artistas", action = ::reviewArtists), 8)
        content.alphaAdd(alphaButton("Voltar às pastas") {
            if (!busy) { review = null; page = 0; render() }
        }, 8)
        paged(scan.rows.filter { it.status != IrisMetadataStatus.CURRENT }) { row ->
            content.alphaAdd(alphaPanel().apply {
                val target = row.target
                val name = if (row.name.isNotBlank() && row.name != target.file.name) "${target.file.name} → ${row.name}" else target.file.name
                if (row.status == IrisMetadataStatus.READY) addView(CheckBox(this@IrisMetadataActivity).apply {
                    text = name
                    setTextColor(alphaSkin().text)
                    buttonTintList = ColorStateList.valueOf(alphaSkin().accent)
                    isChecked = target.file.id in scan.selected
                    setOnCheckedChangeListener { _, checked ->
                        if (checked) scan.selected += target.file.id else scan.selected -= target.file.id
                    }
                }) else alphaAdd(alphaText(name, 16, weight = true))
                alphaAdd(alphaText(target.path, 13, alphaSkin().muted), 4)
                row.owner?.let { alphaAdd(alphaText("Vai para a pasta ${it.folder()}", 14, weight = true), 4) }
                if (row.details.isNotBlank()) alphaAdd(alphaText(row.details, 14), 4)
                if (row.reason.isNotBlank()) alphaAdd(alphaText(row.reason, 14), 4)
                val source = runCatching { URI(row.source) }.getOrNull()
                if (source?.scheme == "https" && source.host in setOf("www.pixiv.net", "danbooru.donmai.us")) {
                    val provider = if (source.host == "www.pixiv.net") "Pixiv" else "Danbooru"
                    alphaAdd(alphaButton("Abrir no $provider") { openExternalBrowser(Uri.parse(row.source)) }, 6)
                }
            }, 10)
        }
    }

    private fun <T> paged(items: List<T>, show: (T) -> Unit) {
        val pageSize = 20
        val last = ((items.size - 1) / pageSize).coerceAtLeast(0)
        page = page.coerceIn(0, last)
        items.drop(page * pageSize).take(pageSize).forEach(show)
        if (last == 0) return
        content.alphaAdd(alphaText("Página ${page + 1} de ${last + 1}", 14), 8)
        if (page > 0) content.alphaAdd(alphaButton("Página anterior") { if (!busy) { page--; render() } }, 6)
        if (page < last) content.alphaAdd(alphaButton("Próxima página") { if (!busy) { page++; render() } }, 6)
    }
}
