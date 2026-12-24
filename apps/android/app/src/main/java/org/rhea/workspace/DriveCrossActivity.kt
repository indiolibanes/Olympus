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

/** Each Danbooru copy beside the Pixiv file that stays, so the person decides what goes to the trash. */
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
        page.alphaAdd(alphaText("O arquivo do Pixiv fica. A cópia marcada do Danbooru vai para a lixeira do Drive, " +
            "com os links de origem guardados no que fica. Toque numa miniatura para ampliar; as que só parecem " +
            "iguais começam desmarcadas.", 14, skin.muted), 6)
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
        plan.matches.filter { it.identical }.forEach { chosen.add(it.booru.item.id) }
    }

    private fun changed() {
        remove.text = if (chosen.isEmpty()) "Nada marcado"
            else "Mandar ${counted(chosen.size, "cópia", "cópias")} para a lixeira"
        remove.alphaEnabled(chosen.isNotEmpty())
        (list.adapter as BaseAdapter).notifyDataSetChanged()
    }

    private fun confirm() {
        if (chosen.isEmpty()) return
        AlertDialog.Builder(this).setTitle("Mandar ${counted(chosen.size, "cópia", "cópias")} para a lixeira?")
            .setMessage("Só os arquivos do Danbooru saem. Eles continuam recuperáveis na lixeira do Google Drive.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Mandar") { _, _ ->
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
            row.addView(card("Pixiv · fica", match.pixiv, width), LinearLayout.LayoutParams(width, -2))
            row.addView(card("Danbooru", match.booru, width),
                LinearLayout.LayoutParams(width, -2).apply { marginStart = alphaDp(8) })
            panel.alphaAdd(row, 8)
            panel.alphaAdd(CheckBox(this@DriveCrossActivity).apply {
                text = "Mandar a cópia do Danbooru para a lixeira"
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
