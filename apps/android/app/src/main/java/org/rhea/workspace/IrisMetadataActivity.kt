package org.rhea.workspace

import android.app.AlertDialog
import android.content.Intent
import android.content.res.ColorStateList
import android.net.Uri
import android.os.Bundle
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

    private fun loadLibrary() = work("Localizando o acervo Illusts…") {
        drive = NativeDrive(applicationContext, requireNotNull(workspace))
        library = IrisDrive(drive)
        val found = library.metadataCatalog()
        if (found.account.isBlank()) throw IOException("Conecte sua conta Google no módulo Google Drive.")
        catalog = found
        showFolders(emptyList(), listOfNotNull(found.branches["Shaft"], found.branches["Danbooru"]))
    }

    private fun open(path: List<DriveItem>) {
        if (busy) return
        val next = path.lastOrNull() ?: return loadLibrary()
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
        work("Preparando a revisão…") {
            examining = true
            render()
            try {
                val scan = review ?: IrisMetadataReview(library.metadataTargets(source, current, currentPath) {
                    say("Lendo $it…")
                }, drive.irisMetadata(source)).also { review = it }
                var first = true
                val notice = scan.examine({
                    if (!first) delay(1_100)
                    first = false
                }) { done, total -> say("Consultando metadados · $done de $total") }
                say(notice ?: "Revisão concluída.")
                page = 0
            } finally {
                examining = false
                if (!isDestroyed) render()
            }
        }
    }

    private fun confirm(scan: IrisMetadataReview) {
        if (busy) return
        val chosen = scan.selected.toSet()
        if (chosen.isEmpty()) { say("Selecione ao menos uma proposta."); return }
        AlertDialog.Builder(this)
            .setTitle("Aplicar alterações?")
            .setMessage("A Íris vai aplicar as propostas de nome e descrição aos ${chosen.size} arquivos selecionados no Drive.")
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
            content.alphaAdd(alphaButton("Pausar revisão") { say("Revisão pausada."); cancelWork() })
            return
        }
        if (catalog == null) {
            content.alphaAdd(alphaButton("Abrir Google Drive") { startActivity(Intent(this, NativeDriveActivity::class.java)) })
            content.alphaAdd(alphaButton("Carregar pastas", action = ::loadLibrary), 8)
            return
        }
        val scan = review
        content.alphaAdd(alphaText(currentPath, 16, weight = true))
        if (scan == null) {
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
        if (!scan.complete) content.alphaAdd(alphaButton("Continuar revisão", action = ::examine), 10)
        if (ready > 0) content.alphaAdd(alphaButton("Aplicar aos selecionados", primary = true) { confirm(scan) }, 10)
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
