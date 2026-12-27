package org.rhea.workspace

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout
import java.io.IOException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

/** The library in Telegram: what each letter holds, what still needs organizing, and the way into Telegram. */
class BibliotecaActivity : ModuleScreen() {
    private lateinit var store: SeriesStore
    private var cloud: TelegramCloud? = null
    private lateinit var content: LinearLayout
    private var expanded: Long? = null
    private var opened = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.TELEGRAM, "Biblioteca", "Organização do acervo no Telegram")
        store = SeriesStore(applicationContext)
        cloud = access?.let(::TelegramCloud)
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
    }

    override fun onResume() {
        super.onResume()
        if (opened) return
        opened = true
        render()
        scope.launch {
            store.open()
            render()
            if (store.stale) refresh(false)
        }
    }

    private fun refresh(fresh: Boolean) = work("Lendo o acervo…") {
        val api = cloud ?: return@work
        var failure: IOException? = null
        try {
            store.refresh(api, fresh) { done, total -> say("Lendo o acervo… letra ${done + 1} de $total") }
        } catch (error: NativeApiError) {
            throw error
        } catch (error: IOException) {
            failure = error
        }
        render()
        say(failure?.message.orEmpty())
    }

    private fun render() {
        content.removeAllViews()
        content.alphaAdd(alphaButton("Acessar Telegram", primary = true, action = ::openTelegramApp))
        content.alphaAdd(alphaButton("Acompanhar reconstrução") {
            startActivity(Intent(this, ReconstructionActivity::class.java))
        }, 8)
        // Preparing a new letter still happens on the hosted page; following and controlling it does not.
        content.alphaAdd(alphaButton("Preparar nova letra (ainda no navegador)") {
            workspace?.let { openWorkspacePage(it, AlphaDestination.TELEGRAM) }
        }, 8)
        content.alphaAdd(alphaButton("Ver séries na Nuvem") {
            startActivity(Intent(this, SeriesActivity::class.java))
        }, 8)
        content.alphaAdd(alphaChips(listOf(alphaChip("↻ Atualizar", false) { refresh(true) })), 14)
        val letters = store.letters()
        if (letters.isEmpty()) return
        val pending = letters.sumOf { letter -> letter.series.count { SeriesCatalog.issues(it).isNotEmpty() } }
        content.alphaAdd(alphaText(if (pending == 0) "Nenhuma pendência nas letras organizadas."
            else "$pending série(s) com algo a organizar.", 14, alphaSkin().muted), 10)
        for (letter in letters) content.alphaAdd(panel(letter), 8)
    }

    private fun panel(letter: Letter): LinearLayout {
        val panel = alphaPanel(14)
        val wrong = letter.series.mapNotNull { item ->
            SeriesCatalog.issues(item).takeIf { it.isNotEmpty() }?.let { item to it }
        }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            minimumHeight = alphaDp(44)
            isFocusable = true
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener {
                expanded = if (expanded == letter.topic) null else letter.topic
                render()
            }
            addView(alphaText("Letra " + SeriesCatalog.letter(letter.title), 16, weight = true))
            addView(alphaText("${letter.series.size} capa(s) e grupo(s) · ${letter.series.sumOf { it.files }} arquivo(s)" +
                (if (letter.partial) " · leitura parcial" else ""), 12, alphaSkin().muted))
            addView(alphaText(if (wrong.isEmpty()) "Em ordem" else "${wrong.size} a organizar ▾", 12, alphaSkin().accent))
        }
        panel.addView(head)
        if (expanded != letter.topic) return panel
        if (wrong.isEmpty()) panel.alphaAdd(alphaText("Todas as séries têm capa, ficha e arquivos em ordem.", 13), 10)
        val bare = letter.series.filter { it.cover && it.malId == null }
        if (bare.isNotEmpty()) {
            panel.alphaAdd(alphaButton(if (bare.size == 1) "Preencher 1 ficha do MAL"
                else "Preencher ${bare.size} fichas do MAL", primary = true) { find(letter, bare) }, 10)
        }
        val repeated = letter.series.filter { it.duplicates.isNotEmpty() }
        if (repeated.isNotEmpty()) {
            val count = repeated.sumOf { it.duplicates.size }
            panel.alphaAdd(alphaButton(if (count == 1) "Apagar 1 capa repetida" else "Apagar $count capas repetidas",
                primary = true) { askRemoval(letter, repeated) }, 10)
        }
        if (letter.series.any { it.unordered }) {
            panel.alphaAdd(alphaText("Fora de ordem: aqui os episódios já aparecem em ordem. No Telegram, as mensagens " +
                "não podem ser movidas; só a reconstrução da letra muda a ordem.", 12, alphaSkin().muted), 8)
        }
        for ((item, issues) in wrong) {
            panel.alphaAdd(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(alphaDp(12), alphaDp(8), alphaDp(12), alphaDp(8))
                background = alphaRipple(alphaSkin().background, AlphaShape.CONTROL)
                isFocusable = true
                accessibilityDelegate = alphaButtonAccessibility
                setOnClickListener { openInTelegram(item.link) }
                addView(alphaText(item.title, 14))
                addView(alphaText(issues.joinToString(", "), 12, alphaSkin().muted))
            }, 6)
            if (item.cover && item.malId == null) {
                panel.alphaAdd(alphaButton("Escolher a ficha de ${item.title}") { pick(letter, item) }, 4)
            }
        }
        return panel
    }

    private fun askRemoval(letter: Letter, repeated: List<Series>) {
        val list = repeated.joinToString("\n") { item ->
            "• ${item.title}" + if (item.duplicates.size > 1) " (${item.duplicates.size} capas)" else ""
        }
        AlertDialog.Builder(this)
            .setTitle("Capas repetidas da letra " + SeriesCatalog.letter(letter.title))
            .setMessage("Serão apagadas do grupo principal, sem desfazer. A capa mantida e os arquivos ficam.\n\n$list")
            .setPositiveButton("Apagar") { _, _ -> removeCovers(letter, repeated.flatMap { it.duplicates }.take(20)) }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun removeCovers(letter: Letter, ids: List<Long>) = work("Apagando capas repetidas…") {
        val api = access ?: return@work
        val telegram = cloud ?: return@work
        val body = JSONObject().put("topicId", letter.topic).put("ids", JSONArray(ids)).put("confirm", true)
        val answer = patiently { api.request("/api/rhea/telegram-mtproto?op=covercleanup", body) }
        if (answer.optString("state") != "covers_removed") {
            throw NativeApiError(409, "O leitor do Telegram não apagou as capas. Atualize e tente de novo.",
                answer.optString("state"))
        }
        store.refreshLetter(telegram, letter.topic)
        render()
        val removed = answer.optInt("removed")
        say(if (removed == 1) "1 capa repetida apagada." else "$removed capas repetidas apagadas.")
    }

    /** Looks for each cover without a sheet and asks before anything is written. */
    private fun find(letter: Letter, bare: List<Series>) = work("Procurando no MyAnimeList…") {
        val api = access ?: return@work
        val found = mutableListOf<PendingSheet>()
        val missed = mutableListOf<String>()
        bare.forEachIndexed { index, item ->
            say("Procurando no MyAnimeList… ${index + 1} de ${bare.size}")
            if (store.info(item.infoKey) == null) {
                patiently { store.lookUp(api, item) }
                delay(350)
            }
            val info = store.info(item.infoKey)
            if (info == null) missed.add(item.title)
            else found.add(PendingSheet(item, info.id, info.titles.firstOrNull() ?: item.title, null))
        }
        store.saveInfo()
        say("")
        confirm(letter, found, missed)
    }

    /** Offers every answer of MyAnimeList, for a title it could not match by itself. */
    private fun pick(letter: Letter, item: Series) = work("Procurando no MyAnimeList…") {
        val api = access ?: return@work
        val answers = patiently { store.candidates(api, item) }.orEmpty()
        if (isFinishing) return@work
        if (answers.isEmpty()) {
            say("O MyAnimeList não devolveu nenhuma ficha para “${item.title}”.")
            return@work
        }
        val choices = answers.map(::candidateOf)
        val labels = choices.map { (it.titles.firstOrNull() ?: "#${it.id}") + (it.year?.let { year -> " ($year)" } ?: "") }
        say("")
        AlertDialog.Builder(this)
            .setTitle("Qual é “${item.title}”?")
            .setItems(labels.toTypedArray()) { _, which ->
                val chosen = choices[which]
                confirm(letter, listOf(PendingSheet(item, chosen.id, chosen.titles.firstOrNull() ?: item.title, chosen.year)),
                    emptyList())
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    private fun confirm(letter: Letter, found: List<PendingSheet>, missed: List<String>) {
        if (isFinishing) return
        val message = buildString {
            if (found.isNotEmpty()) {
                append("A ficha será acrescentada abaixo do nome destas capas no Telegram. Nada é apagado.\n\n")
                for (sheet in found) {
                    append("• ${sheet.item.title} → ${sheet.malTitle}")
                    sheet.year?.let { append(" ($it)") }
                    append('\n')
                }
            }
            if (missed.isNotEmpty()) {
                append("\nSem correspondência exata (use “Escolher a ficha”):\n")
                for (title in missed) append("• $title\n")
            }
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Fichas da letra " + SeriesCatalog.letter(letter.title))
            .setMessage(message)
        if (found.isEmpty()) dialog.setPositiveButton("Entendi", null)
        else dialog.setPositiveButton("Gravar ${found.size}") { _, _ -> write(letter, found) }
            .setNegativeButton("Cancelar", null)
        dialog.show()
    }

    private fun write(letter: Letter, found: List<PendingSheet>) = work("Gravando fichas…") {
        val api = access ?: return@work
        val telegram = cloud ?: return@work
        val written = try {
            SheetWriter.write(telegram, api, letter.topic, found) { done ->
                say("Gravando fichas… ${done + 1} de ${found.size}")
            }
        } catch (error: NativeApiError) {
            // What was written before the failure is shown; running again only completes the rest.
            runCatching { store.refreshLetter(telegram, letter.topic) }
            render()
            throw if (error.state == "busy") NativeApiError(error.status,
                "O leitor está em outra operação. Tente de novo em instantes.") else error
        }
        store.refreshLetter(telegram, letter.topic)
        render()
        say(if (written == found.size) "$written ficha(s) gravada(s)."
            else "$written de ${found.size} ficha(s) gravada(s). As demais não foram alteradas; tente de novo.")
    }

    private fun openTelegramApp() {
        val launch = telegramApps.firstNotNullOfOrNull(packageManager::getLaunchIntentForPackage)
        if (launch != null) startActivity(launch)
        else openExternalBrowser(android.net.Uri.parse("https://play.google.com/store/apps/details?id=" + telegramApps.first()))
    }
}
