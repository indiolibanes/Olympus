package org.rhea.workspace

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.text.Editable
import android.text.TextUtils
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.IOException
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** The Nuvem: the organized library as works and seasons, with their MyAnimeList covers and records. */
class SeriesActivity : ModuleScreen() {
    private val pageSize = 24
    private lateinit var store: SeriesStore
    private var cloud: TelegramCloud? = null
    private var works = emptyList<Work>()
    private var matches = emptyList<Match>()
    private var shown = pageSize
    private var query = ""
    private var letter: String? = null
    private var letters = emptyMap<Long, String>()
    private lateinit var letterRow: LinearLayout
    private var open: Match? = null
    private var expanded = mutableSetOf<Long>()
    private val files = HashMap<Long, MutableList<SeriesFile>>()
    private val synopses = HashMap<Long, String>()
    private val loading = HashSet<Long>()
    private val nextFiles = HashMap<Long, Int>()
    private var listScroll = 0
    private var opened = false
    private var filling: Job? = null
    private var regroup: Job? = null
    private lateinit var content: LinearLayout
    private lateinit var listing: LinearLayout
    private lateinit var count: TextView
    private val coverViews = HashMap<String, MutableList<ImageView>>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.CLOUD, "Nuvem", "Séries do seu acervo, com capa e ficha")
        store = SeriesStore(applicationContext)
        cloud = access?.let(::TelegramCloud)
        query = savedInstanceState?.getString("query").orEmpty()
        letter = savedInstanceState?.getString("letter")
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
    }

    override fun onResume() {
        super.onResume()
        if (opened) {
            // The Biblioteca screen may have completed covers in the meantime.
            if (store.changed && !busy) scope.launch {
                store.open()
                regroupNow()
                if (open == null) renderCards() else renderWork()
                fill()
            } else fill()
            return
        }
        opened = true
        scope.launch {
            store.open()
            regroupNow()
            renderList()
            if (store.stale) refresh(false) else fill()
        }
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putString("query", query)
        out.putString("letter", letter)
    }

    private fun refresh(fresh: Boolean) = work("Lendo o acervo…") {
        val api = cloud ?: return@work
        var failure: IOException? = null
        try {
            store.refresh(api, fresh) { done, total ->
                say("Lendo o acervo… letra ${done + 1} de $total")
                // The first reading shows each letter as soon as it arrives.
                if (done > 0 && works.isEmpty()) {
                    regroupNow()
                    renderCards()
                }
            }
        } catch (error: NativeApiError) {
            throw error
        } catch (error: IOException) {
            failure = error
        }
        files.clear()
        synopses.clear()
        nextFiles.clear()
        regroupNow()
        if (open == null) {
            // Only the cards are drawn again, so a search being typed keeps its place.
            renderCards()
        } else {
            expanded.forEach(::loadFiles)
            renderWork()
        }
        say(failure?.message.orEmpty())
        fill()
    }

    private fun regroupNow() {
        val read = store.letters()
        letters = read.associate { it.topic to SeriesCatalog.letter(it.title) }
        works = SeriesCatalog.works(read.flatMap { it.series }, store::info)
        filter()
    }

    private fun filter() {
        matches = SeriesCatalog.inLetter(SeriesCatalog.search(works, query, store::info), letters, letter)
    }

    /** "Todas" and one chip for each letter that has a series. */
    private fun renderLetters() {
        if (!::letterRow.isInitialized) return
        val at = (letterRow.getChildAt(0) as? android.widget.HorizontalScrollView)?.scrollX ?: 0
        letterRow.removeAllViews()
        val present = works.flatMap { it.entries }.mapNotNull { letters[it.topic] }.distinct().sorted()
        if (present.size < 2) return
        val row = alphaChips((listOf<String?>(null) + present).map { value ->
            alphaChip(value ?: "Todas", letter == value) {
                letter = value
                shown = pageSize
                filter()
                renderCards()
                fill()
            }.apply { contentDescription = if (value == null) "Todas as letras" else "Letra $value" }
        })
        letterRow.addView(row)
        row.post { row.scrollTo(at, 0) }
    }

    /** Asks for the missing MyAnimeList records, the ones on screen first. */
    private fun fill() {
        val api = access ?: return
        if (filling?.isActive == true) return
        filling = scope.launch {
            try {
                if (!api.isConnected()) return@launch
                store.fill(api, ::onScreen, { works.flatMap { it.entries } }) { item -> arrived(item) }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // Covers and records are extra; the list works without them and is asked again next time.
            }
        }
    }

    private fun onScreen(): List<Series> = open?.work?.entries ?: matches.take(shown).flatMap { it.work.entries.take(1) }

    private fun arrived(item: Series) {
        val info = store.info(item.infoKey) ?: return
        coverViews[item.infoKey]?.forEach { showCover(it, info) }
        // New relations and names may join works or change what a search finds.
        regroup?.cancel()
        regroup = scope.launch {
            delay(4_000)
            val before = matches.take(shown).map { it.work.key }
            regroupNow()
            if (open == null && matches.take(shown).map { it.work.key } != before) renderCards()
        }
    }

    private fun showCover(view: ImageView, info: MalInfo) {
        val address = info.cover ?: return
        // The tint belongs to the placeholder icon, never to the cover.
        view.clearColorFilter()
        Thumbnails.load(scope, view, "mal:$address", alphaDp(220)) { store.cover(address) }
    }

    private fun cover(item: Series): ImageView = ImageView(this).apply {
        background = alphaBackground(alphaSkin().background, AlphaShape.CONTROL, alphaSkin().rule)
        setImageResource(R.drawable.ic_folder)
        setColorFilter(alphaSkin().rule)
        scaleType = ImageView.ScaleType.CENTER_INSIDE
        setPadding(alphaDp(18), alphaDp(18), alphaDp(18), alphaDp(18))
        clipToOutline = true
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        coverViews.getOrPut(item.infoKey) { mutableListOf() }.add(this)
        store.info(item.infoKey)?.let { showCover(this, it) }
    }

    private fun renderList() {
        content.removeAllViews()
        val find = alphaField("Buscar série, temporada, estúdio…").apply {
            setText(query)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable) {
                    val text = s.toString().take(80)
                    if (text == query) return
                    query = text
                    shown = pageSize
                    filter()
                    renderCards()
                    fill()
                }
            })
        }
        content.alphaAdd(find)
        content.alphaAdd(alphaChips(listOf(
            alphaChip("↻ Atualizar", false) { refresh(true) },
            alphaChip("Biblioteca", false) { startActivity(Intent(this, BibliotecaActivity::class.java)) },
            alphaChip("Arquivos da Nuvem", false) { startActivity(Intent(this, CloudActivity::class.java)) },
        )), 10)
        letterRow = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.alphaAdd(letterRow, 10)
        count = alphaText("", 13, alphaSkin().muted)
        content.alphaAdd(count, 10)
        listing = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.alphaAdd(listing)
        renderCards()
    }

    private fun renderCards() {
        if (!::listing.isInitialized) return
        renderLetters()
        listing.removeAllViews()
        coverViews.clear()
        val entries = matches.sumOf { it.work.entries.size }
        count.text = if (works.isEmpty()) "" else
            plural(matches.size, "série", "séries") + " · " + plural(entries, "temporada ou edição", "temporadas e edições") +
            (letter?.let { " · letra $it" } ?: "")
        val shelf = letter?.let { wanted -> works.flatMap { it.entries }.firstOrNull { letters[it.topic] == wanted } }
        if (shelf != null) {
            listing.alphaAdd(alphaButton("Ver tópico no Telegram") { openInTelegram(SeriesCatalog.topicLink(shelf)) }, 10, -2)
        }
        if (matches.isEmpty()) {
            if (!busy) listing.alphaAdd(alphaText(if (works.isEmpty()) "Nenhuma série lida ainda. Use ↻ Atualizar."
                else "Nada encontrado. Tente outro nome, ou “nome 2 temporada”.", 14, alphaSkin().muted), 12)
            return
        }
        val width = resources.configuration.screenWidthDp
        val columns = when {
            resources.configuration.fontScale > 1.3f -> 1
            width >= 720 -> 4
            width >= 520 -> 3
            else -> 2
        }
        val coverHeight = (alphaDp(width - 40 - 10 * (columns - 1)) / columns * 1.3f).toInt()
        for (group in matches.take(shown).chunked(columns)) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (match in group) {
                row.addView(card(match, coverHeight), LinearLayout.LayoutParams(0, -2, 1f).apply {
                    if (row.childCount > 0) marginStart = alphaDp(10)
                })
            }
            repeat(columns - group.size) {
                row.addView(View(this), LinearLayout.LayoutParams(0, 0, 1f).apply { marginStart = alphaDp(10) })
            }
            listing.alphaAdd(row, 10)
        }
        if (matches.size > shown) listing.alphaAdd(alphaButton("Mostrar mais") {
            shown += pageSize
            renderCards()
            fill()
        }, 12)
    }

    private fun card(match: Match, coverHeight: Int): View {
        val item = match.work.entries.firstOrNull { it.id in match.hits } ?: match.work.entries.first()
        val total = match.work.entries.size
        val summary = if (total > 1) "$total temporadas e edições" else
            listOfNotNull(item.year?.toString(), plural(item.files, "arquivo", "arquivos")).joinToString(" · ")
        return alphaPanel(10).apply {
            background = alphaRipple(alphaSkin().card, AlphaShape.SURFACE, alphaSkin().rule)
            isFocusable = true
            contentDescription = "${match.work.title}. $summary"
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener { enter(match) }
            addView(cover(item), LinearLayout.LayoutParams(-1, coverHeight))
            alphaAdd(alphaText(match.work.title, 14, weight = true).apply {
                minLines = 2
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
            }, 8)
            alphaAdd(alphaText(summary, 12, alphaSkin().muted).apply { maxLines = 2 }, 2)
        }
    }

    private val scroll: ScrollView? get() = body.parent as? ScrollView

    private fun enter(match: Match) {
        listScroll = scroll?.scrollY ?: 0
        open = match
        expanded = when {
            match.work.entries.size == 1 -> mutableSetOf(match.work.entries.first().id)
            match.hits.size == 1 -> match.hits.toMutableSet()
            else -> mutableSetOf()
        }
        expanded.forEach(::loadFiles)
        renderWork()
        scroll?.post { scroll?.scrollTo(0, 0) }
        fill()
    }

    private fun leave() {
        open = null
        say("")
        renderList()
        scroll?.post { scroll?.scrollTo(0, listScroll) }
    }

    override fun onConfigurationChanged(config: android.content.res.Configuration) {
        super.onConfigurationChanged(config)
        // The number of cards in a row follows the width of the screen.
        if (open == null) renderList() else renderWork()
    }

    @Deprecated("Back returns to the list of series before leaving the screen.")
    override fun onBackPressed() {
        if (open != null) leave()
        else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    private fun renderWork() {
        val current = open ?: return
        // After a refresh or a new relation the same entry may sit in another group.
        val anchor = current.work.entries.first()
        val work = works.firstOrNull { found -> found.entries.any { it.id == anchor.id && it.topic == anchor.topic } }
            ?: current.work
        open = Match(work, current.hits)
        content.removeAllViews()
        coverViews.clear()
        content.alphaAdd(alphaButton("‹ Todas as séries", action = ::leave), width = -2)
        content.alphaAdd(alphaText(work.title, 22, weight = true).apply { alphaHeading() }, 12)
        for (item in work.entries) content.alphaAdd(entry(item, work), 12)
    }

    private fun facts(item: Series): String = listOfNotNull(
        item.year?.toString(),
        formats[item.format],
        item.episodes?.let { plural(it, "episódio", "episódios") },
        item.score?.let { "★ " + String.format(Locale("pt", "BR"), "%.2f", it) },
        item.status,
    ).joinToString(" · ")

    private fun entry(item: Series, work: Work): View {
        val panel = alphaPanel(12)
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            isFocusable = true
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener {
                if (!expanded.remove(item.id)) {
                    expanded.add(item.id)
                    loadFiles(item.id)
                }
                renderWork()
            }
        }
        head.addView(cover(item), LinearLayout.LayoutParams(alphaDp(88), alphaDp(124)).apply { marginEnd = alphaDp(12) })
        head.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(alphaText(SeriesCatalog.label(item, work.entries), 13, alphaSkin().accent, weight = true))
            alphaAdd(alphaText(item.title, 16, weight = true), 2)
            facts(item).takeIf { it.isNotEmpty() }?.let { alphaAdd(alphaText(it, 12, alphaSkin().muted), 4) }
            item.studios.takeIf { it.isNotEmpty() }?.let {
                alphaAdd(alphaText(it.joinToString(", "), 12, alphaSkin().muted), 2)
            }
            alphaAdd(alphaText(listOfNotNull(plural(item.files, "arquivo", "arquivos"),
                SeriesCatalog.formatSize(item.size).takeIf { item.size > 0 },
                item.fansubs.takeIf { it.isNotEmpty() }?.joinToString(", ")).joinToString(" · "), 12), 4)
            alphaAdd(alphaText(if (item.id in expanded) "Fechar ▴" else "Ver arquivos ▾", 12, alphaSkin().accent), 6)
        }, LinearLayout.LayoutParams(0, -2, 1f))
        panel.addView(head)
        if (item.id !in expanded) return panel

        val info = store.info(item.infoKey)
        (synopses[item.id] ?: info?.synopsis)?.takeIf { it.isNotEmpty() }?.let { panel.alphaAdd(alphaText(it, 13), 12) }
        item.genres.takeIf { it.isNotEmpty() }?.let {
            panel.alphaAdd(alphaText(it.joinToString(" · "), 12, alphaSkin().muted), 8)
        }
        SeriesCatalog.issues(item).takeIf { it.isNotEmpty() }?.let {
            panel.alphaAdd(alphaText("A organizar: " + it.joinToString(", "), 12, alphaSkin().accent), 8)
        }
        panel.alphaAdd(alphaButton("Abrir no Telegram", primary = true) { openInTelegram(item.link) }, 10)
        panel.alphaAdd(alphaButton("Corrigir capa…") { askCover(item) }, 8)
        val loaded = files[item.id]
        if (loaded == null) {
            if (item.id in loading) panel.alphaAdd(alphaText("Lendo os arquivos…", 13, alphaSkin().muted), 8)
            else panel.alphaAdd(alphaButton("Ler os arquivos de novo") { loadFiles(item.id); renderWork() }, 8)
            return panel
        }
        val groups = SeriesCatalog.byFansub(loaded)
        for ((fansub, list) in groups) {
            if (groups.size > 1) panel.alphaAdd(fansubHeading(fansub, list.size), 12)
            for (file in list) panel.alphaAdd(fileRow(file, groups.size > 1), 6)
        }
        nextFiles[item.id]?.let { panel.alphaAdd(alphaButton("Carregar mais arquivos") { loadFiles(item.id, it) }, 8) }
        return panel
    }

    /** For a cover published with the wrong work: the name, the sheet and the picture come from MyAnimeList. */
    private fun askCover(item: Series) {
        val field = alphaField("Nome, número ou link no MyAnimeList").apply { setText(item.title) }
        AlertDialog.Builder(this).setTitle("Corrigir capa").setView(field)
            .setPositiveButton("Buscar") { _, _ -> searchCover(item, field.text.toString().trim().take(200)) }
            .setNegativeButton("Cancelar", null).show()
    }

    private fun searchCover(item: Series, query: String) = work("Buscando no MyAnimeList…") {
        val api = access ?: return@work
        if (query.isEmpty()) return@work
        val number = Regex("(?:myanimelist\\.net/anime/|^)(\\d{1,9})").find(query)?.groupValues?.get(1)?.toLong()
        val request = if (number != null) JSONObject().put("malId", number)
            else JSONObject().put("title", query.take(120)).put("provider", "mal")
        val answer = patiently { api.request("/api/rhea/anime-metadata", request) }
        val found = if (answer.optString("state") == "candidates") {
            answer.objects("candidates").filter { it.optString("cover").isNotEmpty() }
        } else emptyList()
        say("")
        if (found.isEmpty()) {
            say("Nada encontrado no MyAnimeList. Tente outro nome ou cole o link.")
            return@work
        }
        val names = found.map { candidate ->
            candidate.getJSONArray("titles").getString(0) +
                candidate.optInt("year").takeIf { it > 0 }?.let { " ($it)" }.orEmpty()
        }
        AlertDialog.Builder(this@SeriesActivity).setTitle("Qual é a capa certa?")
            .setItems(names.toTypedArray()) { _, index -> confirmCover(item, found[index]) }
            .setNegativeButton("Cancelar", null).show()
    }

    private fun confirmCover(item: Series, choice: JSONObject) {
        val title = choice.getJSONArray("titles").getString(0)
        AlertDialog.Builder(this).setTitle("Trocar a capa?")
            .setMessage("Nome, ficha e imagem de “${item.title}” serão substituídos por “$title” no Telegram.")
            .setPositiveButton("Trocar") { _, _ -> replaceCover(item, choice, title) }
            .setNegativeButton("Cancelar", null).show()
    }

    private fun replaceCover(item: Series, choice: JSONObject, title: String) = work("Trocando a capa…") {
        val api = access ?: return@work
        val telegram = cloud ?: return@work
        val wanted = JSONObject().put("malId", choice.getLong("id")).put("caption", title)
        val sheet = patiently { api.request("/api/rhea/anime-metadata", wanted) }.optString("sheet")
        val body = JSONObject().put("topicId", item.topic).put("id", item.id).put("title", title)
            .put("details", sheet).put("image", choice.getString("cover")).put("confirm", true)
        val answer = patiently { api.request("/api/rhea/telegram-mtproto?op=coverfix", body) }
        if (answer.optString("state") != "cover_fixed") {
            throw NativeApiError(409, "A capa não foi trocada. Atualize e tente de novo.", answer.optString("state"))
        }
        store.refreshLetter(telegram, item.topic)
        files.clear()
        nextFiles.clear()
        regroupNow()
        expanded.forEach(::loadFiles)
        renderWork()
        say("Capa trocada.")
    }

    private fun fansubHeading(fansub: String, count: Int): View =
        alphaText((fansub.ifEmpty { "Sem fansub identificado" }) + " · " + plural(count, "arquivo", "arquivos"), 14,
            alphaSkin().accent, weight = true).apply { alphaHeading() }

    private fun fileRow(file: SeriesFile, grouped: Boolean): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        minimumHeight = alphaDp(52)
        gravity = Gravity.CENTER_VERTICAL
        setPadding(alphaDp(12), alphaDp(8), alphaDp(12), alphaDp(8))
        background = alphaRipple(alphaSkin().background, AlphaShape.CONTROL)
        isFocusable = true
        accessibilityDelegate = alphaButtonAccessibility
        setOnClickListener { openInTelegram(file.link) }
        val episode = file.episode?.let { "Episódio $it" + (file.part?.let { part -> " · parte $part" } ?: "") }
        if (episode != null) addView(alphaText(episode, 14, weight = true))
        addView(alphaText(file.name, if (episode == null) 13 else 11, alphaSkin().muted).apply {
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.MIDDLE
        })
        addView(alphaText(listOfNotNull(SeriesCatalog.formatSize(file.size),
            file.fansub.takeIf { !grouped && it.isNotEmpty() }).joinToString(" · "), 11, alphaSkin().muted))
    }

    /** Reads the files of one entry on its own, so it never stops a reading of the library that is running. */
    private fun loadFiles(id: Long, after: Int = 0) {
        if (after == 0 && files.containsKey(id)) return
        val api = cloud ?: return
        val item = open?.work?.entries?.firstOrNull { it.id == id } ?: return
        if (!loading.add(id)) return
        scope.launch {
            try {
                val answer = api.seriesFiles(item.topic, id, after)
                if (answer.optString("status") == "unavailable") {
                    throw IOException("Esta capa mudou no Telegram. Use ↻ Atualizar na lista.")
                }
                answer.objects("series").firstOrNull()?.optString("synopsis")?.takeIf { it.isNotEmpty() }
                    ?.let { synopses[id] = it }
                val list = files.getOrPut(id) { mutableListOf() }
                list.addAll(answer.objects("files").map(::seriesFileFrom).filter { file -> list.none { it.id == file.id } })
                if (answer.isNull("next")) nextFiles.remove(id) else nextFiles[id] = answer.getInt("next")
            } catch (error: CancellationException) {
                throw error
            } catch (error: IOException) {
                say(error.message ?: "Sem conexão com o workspace. Tente novamente.")
            } catch (_: Exception) {
                say("O workspace retornou uma resposta inesperada.")
            } finally {
                loading.remove(id)
            }
            if (open != null) renderWork()
        }
    }

    private fun plural(count: Int, one: String, many: String) = "$count ${if (count == 1) one else many}"

    private companion object {
        val formats = mapOf("TV" to "TV", "TV_SHORT" to "Série curta", "MOVIE" to "Filme", "SPECIAL" to "Especial",
            "OVA" to "OVA", "ONA" to "ONA", "MUSIC" to "Clipe")
    }
}
