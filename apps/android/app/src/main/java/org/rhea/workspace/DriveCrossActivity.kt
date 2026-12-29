package org.rhea.workspace

import android.app.Activity
import android.app.AlertDialog
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.BaseAdapter
import android.widget.CheckBox
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Each repeated drawing side by side, so the person decides what happens before anything changes. */
class DriveCrossActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val chosen = linkedSetOf<String>()
    private lateinit var drive: NativeDrive
    private lateinit var plan: CrossPlan
    private lateinit var remove: TextView
    private lateinit var list: ListView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val workspace = configuredWorkspace(this)
        val state = CloudLibraryWork.state.value
        val found = state.cross
        if (workspace == null || found == null || found.matches.isEmpty() || state.stage != null ||
            state.origin != workspace.connectionKey) {
            finish()
            return
        }
        drive = NativeDrive(applicationContext, workspace)
        plan = found
        val saved = savedInstanceState?.getStringArrayList("chosen")
        if (saved != null) chosen.addAll(saved) else selectIdentical()

        val skin = alphaSkin()
        window.setBackgroundDrawable(ColorDrawable(skin.background))
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(16), alphaDp(16), alphaDp(16), alphaDp(16))
        }
        val frame = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = moduleSurface(skin)
            addView(page, LinearLayout.LayoutParams(-1, -1))
        }
        if (Build.VERSION.SDK_INT >= 30) {
            frame.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
        setContentView(frame)
        alphaBack(page)
        page.alphaAdd(alphaTitle("Pixiv × Danbooru").apply { setTextSize(28f) }, 10)
        fun total(action: CrossAction) = plan.matches.count { it.action == action }
        page.alphaAdd(alphaText("Em cada par, uma cópia fica e a outra vai para a lixeira do Drive. " +
            "Pixiv já organizado: ${total(CrossAction.KEEP_PIXIV)} · vão para a pasta do artista: " +
            "${total(CrossAction.MOVE_TO_ARTIST)} · fica a do Danbooru: ${total(CrossAction.KEEP_BOORU)}. " +
            "As que só parecem iguais começam desmarcadas.", 14, skin.muted), 6)
        list = ListView(this).apply {
            divider = ColorDrawable(0)
            dividerHeight = alphaDp(10)
            clipToPadding = false
            adapter = Pairs()
        }
        page.addView(list, LinearLayout.LayoutParams(-1, 0, 1f).apply { topMargin = alphaDp(12) })
        page.alphaAdd(alphaChips(listOf(
            alphaChip("Marcar as idênticas", false) { chosen.clear(); selectIdentical(); changed() },
            alphaChip("Desmarcar tudo", false) { chosen.clear(); changed() },
        )), 10)
        remove = alphaButton("", primary = true, action = ::confirm)
        page.alphaAdd(remove, 8)
        changed()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putStringArrayList("chosen", ArrayList(chosen))
        super.onSaveInstanceState(outState)
    }

    private fun selectIdentical() {
        plan.matches.filter { it.identical && !it.pending }.forEach { chosen.add(it.booru.item.id) }
    }

    private fun changed() {
        remove.text = if (chosen.isEmpty()) "Nada marcado"
            else "Organizar ${counted(chosen.size, "par", "pares")}"
        remove.alphaEnabled(chosen.isNotEmpty())
        (list.adapter as BaseAdapter).notifyDataSetChanged()
    }

    private fun confirm() {
        if (chosen.isEmpty()) return
        AlertDialog.Builder(this).setTitle("Organizar ${counted(chosen.size, "par", "pares")}?")
            .setMessage("Só as cópias marcadas para sair vão para a lixeira do Google Drive, de onde podem ser " +
                "recuperadas. Onde o Pixiv informou o artista, o desenho vai antes para a pasta dele.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Organizar") { _, _ ->
                CloudLibraryWork.trashCopies(this, drive, plan, chosen.toSet())
                finish()
            }.show()
    }

    private fun picture(file: CloudImage, side: Int) = ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        background = alphaBackground(alphaSkin().background, AlphaShape.TAG)
        clipToOutline = true
        contentDescription = "Ampliar ${file.item.name}"
        Thumbnails.load(scope, this, "drive:${file.item.id}:${file.item.version}", side) {
            drive.access.bytes("/api/rhea/mobile-drive-image?id=${Uri.encode(file.item.id)}",
                limit = 12 * 1024 * 1024).bytes
        }
        setOnClickListener { enlarge(file) }
    }

    /** The original, not the preview: a small change between two variants has to be visible. */
    private fun enlarge(file: CloudImage) {
        val large = ImageView(this).apply {
            adjustViewBounds = true
            minimumHeight = alphaDp(320)
            contentDescription = file.item.name
        }
        AlertDialog.Builder(this).setTitle(file.item.name).setView(large).setPositiveButton("Fechar", null).show()
        val side = resources.displayMetrics.widthPixels * 2
        scope.launch {
            val bitmap = runCatching {
                val bytes = drive.access.bytes("/api/rhea/mobile-drive-image?quality=analysis&id=" +
                    Uri.encode(file.item.id), limit = 12 * 1024 * 1024).bytes
                withContext(Dispatchers.Default) { Thumbnails.decode(bytes, side) }
            }.getOrNull()
            if (bitmap == null) large.contentDescription = "Não foi possível ampliar ${file.item.name}"
            large.setImageBitmap(bitmap)
        }
    }

    private fun card(source: String, file: CloudImage, width: Int): LinearLayout {
        val skin = alphaSkin()
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = alphaBackground(skin.background, AlphaShape.CONTROL, skin.rule)
            setPadding(alphaDp(8), alphaDp(8), alphaDp(8), alphaDp(6))
        }
        card.addView(picture(file, width), LinearLayout.LayoutParams(-1, width - alphaDp(16)))
        card.alphaAdd(alphaText(source, 13, weight = true), 6)
        card.alphaAdd(alphaText(file.item.name, 12).apply { maxLines = 2 }, 2)
        card.alphaAdd(alphaText(file.folderName, 12, skin.muted).apply { maxLines = 1 }, 2)
        val size = file.item.size?.let { Formatter.formatShortFileSize(this, it) }.orEmpty()
        val pixels = file.item.width?.let { "$it × ${file.item.height}" }
        card.alphaAdd(alphaText(listOfNotNull(pixels, size).joinToString(" · "), 12, skin.muted), 2)
        return card
    }

    private inner class Pairs : BaseAdapter() {
        override fun getCount() = plan.matches.size
        override fun getItem(position: Int) = plan.matches[position]
        override fun getItemId(position: Int) = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val match = plan.matches[position]
            val id = match.booru.item.id
            val panel = alphaPanel(12)
            panel.alphaAdd(alphaText(if (match.identical) "${position + 1} · Arquivos idênticos"
                else "${position + 1} · Parece a mesma imagem, arquivos diferentes", 14, weight = true))
            val width = (resources.displayMetrics.widthPixels - alphaDp(32 + 24 + 8)) / 2
            val row = LinearLayout(this@DriveCrossActivity).apply { gravity = Gravity.TOP }
            val booruStays = match.action == CrossAction.KEEP_BOORU
            row.addView(card(when (match.action) {
                CrossAction.KEEP_PIXIV -> "Pixiv · fica"
                CrossAction.MOVE_TO_ARTIST -> "Fica · vai para ${match.owner!!.folder()}"
                CrossAction.KEEP_BOORU -> if (match.pending) "Solta · Pixiv sem resposta" else "Solta · sai"
            }, match.pixiv, width), LinearLayout.LayoutParams(width, -2))
            row.addView(card(if (booruStays) "Danbooru · fica" else "Danbooru · sai", match.booru, width),
                LinearLayout.LayoutParams(width, -2).apply { marginStart = alphaDp(8) })
            panel.alphaAdd(row, 8)
            panel.alphaAdd(CheckBox(this@DriveCrossActivity).apply {
                text = when (match.action) {
                    CrossAction.KEEP_PIXIV -> "Mandar a cópia do Danbooru para a lixeira"
                    CrossAction.MOVE_TO_ARTIST -> "Mover para o artista e remover a do Danbooru"
                    CrossAction.KEEP_BOORU -> "Manter a do Danbooru e remover a solta"
                }
                setTextColor(alphaSkin().text)
                isChecked = id in chosen
                setOnClickListener {
                    if (isChecked) chosen.add(id) else chosen.remove(id)
                    changed()
                }
            }, 6)
            return panel
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
