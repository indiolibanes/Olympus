package org.rhea.workspace

import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout
import java.io.IOException
import kotlinx.coroutines.launch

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
        content.alphaAdd(alphaButton("Organizar no navegador (conferir, reparar, limpar)") {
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
        }
        return panel
    }

    private fun openTelegramApp() {
        val launch = telegramApps.firstNotNullOfOrNull(packageManager::getLaunchIntentForPackage)
        if (launch != null) startActivity(launch)
        else openExternalBrowser(android.net.Uri.parse("https://play.google.com/store/apps/details?id=" + telegramApps.first()))
    }
}
