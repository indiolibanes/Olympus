package org.rhea.workspace

import android.app.Activity
import android.app.AlertDialog
import android.graphics.BitmapFactory
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.text.format.Formatter
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.BaseAdapter
import android.widget.CheckBox
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import android.widget.Toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Identical files side by side, so the person compares them and chooses which ones leave the phone. */
class ShaftDuplicatesActivity : Activity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val chosen = linkedSetOf<String>()
    private var groups = emptyList<List<ShaftCopy>>()
    private lateinit var tree: Uri
    private lateinit var remove: TextView
    private lateinit var list: ListView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val scan = ShaftSession.get(applicationContext).state.value.scan
        if (scan == null || scan.duplicates.isEmpty()) {
            finish()
            return
        }
        tree = Uri.parse(scan.treeUri)
        groups = scan.duplicates
        val saved = savedInstanceState?.getStringArrayList("chosen")
        if (saved != null) chosen.addAll(saved) else selectExtras()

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
        val spare = groups.sumOf { group -> group.drop(1).sumOf { it.size } }
        page.alphaAdd(alphaTitle("Duplicados").apply { setTextSize(30f) }, 10)
        page.alphaAdd(alphaText("${counted(groups.size, "imagem repetida", "imagens repetidas")} no aparelho, " +
            "${Formatter.formatShortFileSize(this, spare)} em cópias. O conteúdo é idêntico byte a byte; " +
            "toque numa miniatura para ampliar e marque o que deve sair.", 14, skin.muted), 6)
        list = ListView(this).apply {
            divider = ColorDrawable(0)
            dividerHeight = alphaDp(10)
            clipToPadding = false
            adapter = Groups()
        }
        page.addView(list, LinearLayout.LayoutParams(-1, 0, 1f).apply { topMargin = alphaDp(12) })
        page.alphaAdd(alphaChips(listOf(
            alphaChip("Marcar as sobras", false) { chosen.clear(); selectExtras(); changed() },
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

    /** Everything but the first copy of each set: the organized or best named one stays. */
    private fun selectExtras() {
        for (group in groups) for (copy in group.drop(1)) chosen.add(copy.id)
    }

    private fun changed() {
        val bytes = groups.sumOf { group -> group.filter { it.id in chosen }.sumOf { it.size } }
        remove.text = if (chosen.isEmpty()) "Nada marcado"
            else "Excluir ${counted(chosen.size, "cópia", "cópias")} · ${Formatter.formatShortFileSize(this, bytes)}"
        remove.alphaEnabled(chosen.isNotEmpty())
        (list.adapter as BaseAdapter).notifyDataSetChanged()
    }

    private fun confirm() {
        if (chosen.isEmpty()) return
        AlertDialog.Builder(this).setTitle("Excluir ${counted(chosen.size, "cópia", "cópias")}?")
            .setMessage("A exclusão no aparelho é permanente. Cada arquivo só sai depois que uma cópia que fica " +
                "for lida de novo e continuar idêntica.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Excluir") { _, _ ->
                ShaftSession.get(applicationContext).deleteCopies(tree, chosen.toSet())
                finish()
            }.show()
    }

    private fun uri(copy: ShaftCopy): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, copy.id)

    private fun picture(copy: ShaftCopy, side: Int) = ImageView(this).apply {
        scaleType = ImageView.ScaleType.CENTER_CROP
        background = alphaBackground(alphaSkin().background, AlphaShape.TAG)
        clipToOutline = true
        contentDescription = "Ampliar ${copy.name}"
        val source = uri(copy)
        Thumbnails.load(scope, this, "local|${copy.id}|$side", side) {
            withContext(Dispatchers.IO) { contentResolver.openInputStream(source)!!.use { it.readBytes() } }
        }
    }

    private fun enlarge(copy: ShaftCopy) {
        val large = ImageView(this).apply {
            adjustViewBounds = true
            minimumHeight = alphaDp(320)
            contentDescription = copy.name
        }
        AlertDialog.Builder(this).setTitle(copy.name).setView(large).setPositiveButton("Fechar", null).show()
        val source = uri(copy)
        val side = resources.displayMetrics.widthPixels
        scope.launch {
            val bitmap = withContext(Dispatchers.IO) {
                runCatching {
                    contentResolver.openInputStream(source)!!.use { Thumbnails.decode(it.readBytes(), side) }
                }.getOrNull()
            }
            large.setImageBitmap(bitmap)
        }
    }

    private fun card(group: List<ShaftCopy>, copy: ShaftCopy, width: Int): View {
        val skin = alphaSkin()
        val marked = copy.id in chosen
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = alphaBackground(skin.background, AlphaShape.CONTROL, if (marked) 0xFFFF8A80.toInt() else skin.rule)
            setPadding(alphaDp(8), alphaDp(8), alphaDp(8), alphaDp(4))
        }
        card.addView(picture(copy, width).apply { setOnClickListener { enlarge(copy) } },
            LinearLayout.LayoutParams(-1, width - alphaDp(16)))
        card.alphaAdd(alphaText(copy.name, 12, weight = true).apply { maxLines = 2 }, 6)
        val size = alphaText(Formatter.formatShortFileSize(this, copy.size), 12, skin.muted)
        card.alphaAdd(alphaText(copy.folder?.let { "Pasta $it" } ?: "Fora das pastas de artista", 12, skin.muted).apply {
            maxLines = 2
        }, 2)
        card.alphaAdd(size, 2)
        val source = uri(copy)
        scope.launch {
            val bounds = withContext(Dispatchers.IO) {
                runCatching {
                    BitmapFactory.Options().apply { inJustDecodeBounds = true }.also { options ->
                        contentResolver.openInputStream(source)?.use { BitmapFactory.decodeStream(it, null, options) }
                    }
                }.getOrNull()
            }
            if (bounds != null && bounds.outWidth > 0) {
                size.text = "${bounds.outWidth} × ${bounds.outHeight} · ${size.text}"
            }
        }
        card.alphaAdd(CheckBox(this).apply {
            text = "Excluir"
            setTextColor(if (marked) 0xFFFF8A80.toInt() else skin.text)
            isChecked = marked
            setOnClickListener {
                if (!isChecked) chosen.remove(copy.id)
                else if (group.any { it.id != copy.id && it.id !in chosen }) chosen.add(copy.id)
                else Toast.makeText(this@ShaftDuplicatesActivity, "Pelo menos uma cópia precisa ficar.",
                    Toast.LENGTH_SHORT).show()
                changed()
            }
        }, 4)
        return card
    }

    private inner class Groups : BaseAdapter() {
        override fun getCount() = groups.size
        override fun getItem(position: Int) = groups[position]
        override fun getItemId(position: Int) = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
            val group = groups[position]
            val panel = alphaPanel(12)
            panel.alphaAdd(alphaText("${position + 1} · ${group.size} cópias idênticas", 14, weight = true))
            // Two copies sit side by side; a third peeks in to show the row scrolls.
            val inner = resources.displayMetrics.widthPixels - alphaDp(32 + 24 + 8)
            val width = if (group.size > 2) (inner * .46f).toInt() else inner / 2
            val row = LinearLayout(this@ShaftDuplicatesActivity).apply { gravity = Gravity.TOP }
            group.forEachIndexed { index, copy ->
                row.addView(card(group, copy, width), LinearLayout.LayoutParams(width, -2).apply {
                    if (index > 0) marginStart = alphaDp(8)
                })
            }
            panel.alphaAdd(HorizontalScrollView(this@ShaftDuplicatesActivity).apply {
                isHorizontalScrollBarEnabled = false
                addView(row)
            }, 8)
            return panel
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
