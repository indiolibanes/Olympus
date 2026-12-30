package org.rhea.workspace

import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.text.Editable
import android.text.TextWatcher
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.graphics.Color
import android.widget.TextView
import android.widget.Toast
import android.view.WindowManager
import java.io.IOException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Íris on the phone: read a gallery, choose illustrations, keep them on the device or in the Drive. */
class IrisActivity : ModuleScreen() {
    private var source: IrisSource? = null
    private var drive: NativeDrive? = null
    private var url = ""
    private var label = ""
    private var items = emptyList<IrisItem>()
    private var next: Any? = null
    private var omitted = 0
    private var canFavorite = false
    private val selected = linkedSetOf<String>()
    private var hideAdult = true
    private var hideAi = false
    private var deleted = false
    private var awaitingSave = emptyList<IrisItem>()
    private var finishedSeen = 0
    private var comparison: Comparison? = null
    private var follow: Followed? = null
    /** Newest post per followed tag in the list on screen, kept until it is marked as seen. */
    private var news: Map<String, Long>? = null
    private var awaitingZip = emptyList<IrisItem>()
    private val tiles = mutableMapOf<String, Pair<View, TextView>>()
    private lateinit var field: EditText
    private lateinit var options: LinearLayout
    private lateinit var transfer: LinearLayout
    private lateinit var results: LinearLayout
    private lateinit var actions: LinearLayout
    /** The views of the list on screen, so later pages are appended without rebuilding it. */
    private var listing: LinearLayout? = null
    private var counted: TextView? = null
    private var footer: LinearLayout? = null
    private val shown = mutableSetOf<String>()
    private var reading = false
    /** Changes with every new list, so a read that was replaced cannot add to the next one. */
    private var listId = 0

    private val preferences get() = getSharedPreferences("iris", Context.MODE_PRIVATE)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.IRIS, "Íris", "Ilustrações de Danbooru, Pixiv e portfólios")
        source = access?.let(::IrisSource)
        drive = workspace?.let { NativeDrive(applicationContext, it) }
        hideAdult = preferences.getBoolean("hide-adult", true)
        hideAi = preferences.getBoolean("hide-ai", false)

        body.alphaAdd(alphaChips(listOf(
            alphaChip("Comparar artistas", false, ::askArtist),
            alphaChip("Pixiv × Danbooru", false) {
                startActivity(Intent(this, NativeDriveActivity::class.java)
                    .putExtra(NativeDriveActivity.EXTRA_CROSS, true))
            },
            alphaChip("Listas", false, ::showFollowing),
            alphaChip("Wallpapers", false) { startActivity(Intent(this, WallpaperActivity::class.java)) },
            alphaChip("Biblioteca local", false) {
                startActivity(Intent(this, ShaftMigrationActivity::class.java).putExtra("iris-theme", true))
            },
        )), 14)
        body.alphaAdd(alphaButton("Revisar nomes e metadados") {
            startActivity(Intent(this, IrisMetadataActivity::class.java))
        }, 10)
        field = alphaField("Endereço do perfil, post ou busca").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            setOnEditorActionListener { _, actionId, _ ->
                if (actionId != EditorInfo.IME_ACTION_GO) return@setOnEditorActionListener false
                analyze()
                true
            }
        }
        body.alphaAdd(field, 14)
        options = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(options, 8)
        renderOptions()
        body.alphaAdd(alphaButton("Analisar", primary = true, action = ::analyze), 10)
        transfer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(transfer, 10)
        actions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(actions, 4)
        results = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(results, 4)

        url = savedInstanceState?.getString("url").orEmpty()
        field.setText(url)
        if (savedInstanceState == null) receive(intent)
        finishedSeen = IrisTransfers.state.value.finished
        scope.launch { IrisTransfers.state.collect { renderTransfer(it) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receive(intent)
    }

    /** A link shared from another app only fills the field; reading it still takes a tap. */
    private fun receive(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND) return
        val shared = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val link = Regex("https://\\S{1,2000}").find(shared)?.value ?: return
        field.setText(link)
        say("Endereço recebido. Toque em Analisar.")
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putString("url", field.text.toString())
    }

    private fun renderOptions() {
        options.removeAllViews()
        val paste = alphaChip("Colar", false) {
            val text = getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }
                ?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
            if (text.isEmpty()) say("A área de transferência está vazia.") else field.setText(text)
        }
        options.alphaAdd(alphaChips(listOf(
            paste,
            alphaChip("Ocultar +18", hideAdult) {
                hideAdult = !hideAdult
                preferences.edit().putBoolean("hide-adult", hideAdult).apply()
                renderOptions()
            },
            alphaChip("Ocultar IA", hideAi) {
                hideAi = !hideAi
                preferences.edit().putBoolean("hide-ai", hideAi).apply()
                renderOptions()
            },
            alphaChip("Incluir excluídos", deleted) {
                deleted = !deleted
                renderOptions()
            },
        )))
    }

    private fun analyze() {
        val address = field.text.toString().trim()
        if (!address.startsWith("https://")) {
            say("Cole um endereço que comece com https://.")
            return
        }
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            .hideSoftInputFromWindow(field.windowToken, 0)
        comparison = null
        news = null
        follow = null
        listId++
        work("Lendo a fonte…", replace = true) {
            read(address, null)
            readRest()
        }
    }

    /** Pages still to be read, one work each. */
    private class WorkQueue(val pages: List<String>)

    /** The outcome of a comparison, kept above the list of what is missing. */
    private class Comparison(val name: String, val query: ArtistQuery, val gap: ArtistGap, val notes: List<String>,
        val missingPosts: List<IrisItem> = emptyList(), val newerPosts: List<IrisItem> = emptyList())

    /** The artists already in the Shaft folders, so comparing is one tap. A typed link goes straight. */
    private fun askArtist() {
        val typed = field.text.toString().trim()
        if (typed.startsWith("https://")) artistQuery(typed)?.let { compare(it); return }
        hideKeyboard()
        work("Procurando os artistas do Shaft…", replace = true) {
            var note = ""
            val onDrive = try {
                drive?.let { IrisDrive(it).shaftArtists() }.orEmpty()
            } catch (error: IOException) {
                if (error is NativeApiError && error.status == 401) throw error
                note = "O Drive não foi conferido: " + (error.message ?: "sem resposta")
                emptyList()
            }
            val artists = knownArtists(onDrive, phoneArtistFolders(this, phoneTrees()))
            say(note)
            if (artists.isEmpty()) typeArtist() else pickArtist(artists)
        }
    }

    private fun pickArtist(artists: List<KnownArtist>) {
        var shown = artists
        val adapter = ArrayAdapter<String>(this, android.R.layout.simple_list_item_1, mutableListOf())
        fun label(artist: KnownArtist) = artist.name + " · " +
            listOfNotNull("Drive".takeIf { artist.onDrive }, "celular".takeIf { artist.onPhone }).joinToString(" e ")
        fun filter(text: String) {
            val wanted = plainName(text)
            shown = artists.filter { wanted.isEmpty() || wanted in plainName(it.name) || it.id.startsWith(wanted) }
            adapter.clear()
            adapter.addAll(shown.map(::label))
        }
        filter("")
        val find = alphaField("Buscar artista").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(text: Editable?) = filter(text?.toString().orEmpty())
            })
        }
        val list = ListView(this).apply { this.adapter = adapter }
        val view = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(20), alphaDp(4), alphaDp(20), 0)
            addView(find, LinearLayout.LayoutParams(-1, -2))
            addView(list, LinearLayout.LayoutParams(-1, resources.displayMetrics.heightPixels / 2))
        }
        val dialog = AlertDialog.Builder(this).setTitle("Comparar artistas · ${artists.size}").setView(view)
            .setNegativeButton("Fechar", null)
            .setNeutralButton("Outro artista…") { _, _ -> typeArtist() }.create()
        list.setOnItemClickListener { _, _, position, _ ->
            val artist = shown.getOrNull(position) ?: return@setOnItemClickListener
            dialog.dismiss()
            artistQuery(artist.id)?.let(::compare)
        }
        dialog.show()
    }

    private fun typeArtist() {
        val input = alphaField("Link do artista, ID do Pixiv ou tag do Danbooru").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            artistQuery(field.text.toString())?.let { setText(field.text) }
        }
        AlertDialog.Builder(this).setTitle("Comparar artista")
            .setMessage("Confiro o que você já tem no Drive e no celular e mostro só o que falta.")
            .setView(LinearLayout(this).apply {
                setPadding(alphaDp(20), 0, alphaDp(20), 0)
                addView(input, LinearLayout.LayoutParams(-1, -2))
            })
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Comparar") { _, _ ->
                val query = artistQuery(input.text.toString())
                if (query == null) say("Não reconheci o artista. Use o link do perfil, o ID do Pixiv ou a tag do Danbooru.")
                else compare(query)
            }.show()
    }

    private fun hideKeyboard() {
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            .hideSoftInputFromWindow(field.windowToken, 0)
    }

    /** Followed Danbooru tags, the native version of the web list. */
    private fun showFollowing() {
        val store = FollowStore(this)
        val rows = store.all()
        val view = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(20), alphaDp(8), alphaDp(20), alphaDp(8))
        }
        view.addView(alphaText(if (rows.isEmpty()) "Acompanhe tags do Danbooru e veja só o que é novo."
            else "Toque em uma tag para deixar de acompanhar.", 14, alphaSkin().muted))
        lateinit var dialog: AlertDialog
        if (rows.isNotEmpty()) view.alphaAdd(alphaButton("Atualizar novidades", primary = true) {
            dialog.dismiss()
            updateFollowing()
        }, 10)
        view.alphaAdd(alphaButton("Adicionar links") { dialog.dismiss(); addLinks() }, 8)
        for (row in rows) view.alphaAdd(alphaButton("✕  " + row.tag.replace('_', ' ')) {
            dialog.dismiss()
            AlertDialog.Builder(this).setTitle("Deixar de acompanhar?").setMessage(row.tag)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Remover") { _, _ ->
                    store.remove(row.url)
                    if (follow != null) renderResults(animate = false)
                    showFollowing()
                }.show()
        }, 8)
        dialog = AlertDialog.Builder(this).setTitle("Listas · ${rows.size}")
            .setView(android.widget.ScrollView(this).apply { addView(view) })
            .setNegativeButton("Fechar", null).create()
        dialog.show()
    }

    private fun addLinks() {
        val input = alphaField("Um perfil ou busca de tag do Danbooru por linha").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI or
                InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 3
            val typed = field.text.toString().trim()
            if (followLinks(typed).first.isNotEmpty()) setText(typed)
        }
        AlertDialog.Builder(this).setTitle("Acompanhar links")
            .setView(LinearLayout(this).apply {
                setPadding(alphaDp(20), 0, alphaDp(20), 0)
                addView(input, LinearLayout.LayoutParams(-1, -2))
            })
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Acompanhar") { _, _ -> follow(input.text.toString()) }.show()
    }

    private fun follow(text: String) {
        val (links, refused) = followLinks(text)
        if (links.isEmpty()) {
            say("Use um perfil ou uma busca de uma tag do Danbooru.")
            return
        }
        work("Acompanhando…", replace = true) {
            val api = source ?: return@work
            val store = FollowStore(this)
            var added = 0
            var skipped = refused.size
            for ((index, link) in links.take(MAX_FOLLOWED).withIndex()) {
                if (index > 0) delay(1000)
                try {
                    if (store.add(api.followable(link))) added++ else skipped++
                } catch (error: NativeApiError) {
                    if (error.status in listOf(401, 403, 429)) throw error
                    skipped++
                }
            }
            say(counted(added, "tag adicionada", "tags adicionadas") +
                if (skipped > 0) " · $skipped repetidas ou não aceitas" else "")
        }
    }

    private fun updateFollowing() {
        hideKeyboard()
        work("Consultando o Danbooru…", replace = true) {
            val api = source ?: return@work
            comparison = null
            follow = null
            listId++
            val latest = mutableMapOf<String, Long>()
            val found = mutableListOf<NewPost>()
            var failed = 0
            for ((index, row) in FollowStore(this).all().withIndex()) {
                if (index > 0) delay(1000)
                try {
                    val (posts, newest) = api.newPosts(row)
                    found += posts.filterNot { (hideAdult && it.adult) || (hideAi && it.ai) }
                    latest[row.url] = newest
                } catch (error: NativeApiError) {
                    if (error.status in listOf(401, 403, 429)) throw error
                    failed++
                }
            }
            val pages = found.sortedByDescending { it.postId }.map { it.page }.distinct()
            news = latest
            url = "following"
            label = "Novidades · ${pages.size}"
            items = emptyList()
            next = null
            omitted = 0
            canFavorite = false
            selected.clear()
            renderResults(animate = false)
            if (pages.isNotEmpty()) {
                readQueue(WorkQueue(pages))
                readRest()
            }
            say(if (failed > 0) "A consulta ficou incompleta: $failed sem resposta."
                else if (pages.isEmpty()) "Nenhuma ilustração nova." else "")
        }
    }

    /** Folders the person already granted: the download destination and the organized library. */
    private fun phoneTrees(): List<Uri> {
        val shaft = getSharedPreferences("shaft", Context.MODE_PRIVATE)
        val readable = contentResolver.persistedUriPermissions.filter { it.isReadPermission }.map { it.uri }.toSet()
        return listOfNotNull(preferences.getString("destination", null), shaft.getString("folder", null),
            shaft.getString("pictures", null)).distinct().map(Uri::parse).filter { it in readable }
    }

    private fun compare(query: ArtistQuery) {
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            .hideSoftInputFromWindow(field.windowToken, 0)
        work("Comparando o artista…", replace = true) {
            val api = source ?: return@work
            comparison = null
            news = null
            follow = null
            listId++
            url = ""
            items = emptyList()
            next = null
            selected.clear()
            renderResults(animate = false)
            if (query.platform == ArtistPlatform.PIXIV) comparePixiv(api, query) else compareBooru(api, query)
        }
    }

    private suspend fun keptOnDrive(pixiv: String?, names: Set<String>, notes: MutableList<String>): List<DriveItem> {
        val target = drive ?: return emptyList()
        say("Conferindo o Drive…")
        return try {
            IrisDrive(target).kept(pixiv, names)
        } catch (error: IOException) {
            notes += "O Drive não foi conferido: " + (error.message ?: "sem resposta") +
                " A lista abaixo considera só o celular."
            emptyList()
        }
    }

    private suspend fun keptOnPhone(notes: MutableList<String>): List<PhoneFile> {
        say("Conferindo o celular…")
        val trees = phoneTrees()
        if (trees.isEmpty()) {
            notes += "Nenhuma pasta do celular liberada: escolha a pasta na Biblioteca local para conferi-la."
            return emptyList()
        }
        val (files, unreadable) = phoneImages(this, trees)
        if (unreadable > 0) notes += counted(unreadable, "pasta do celular não pôde ser lida.",
            "pastas do celular não puderam ser lidas.")
        return files
    }

    private suspend fun comparePixiv(api: IrisSource, query: ArtistQuery) {
        say("Lendo as obras no Pixiv…")
        val (name, works) = api.pixivWorks(query.key)
        val notes = mutableListOf<String>()
        val onDrive = keptOnDrive(query.key, emptySet(), notes)
        val onPhone = keptOnPhone(notes)
        val gap = pixivGap(works, onDrive.map { it.name }, onPhone.map { it.name })
        notes += "Confiro pelo número da obra no nome do arquivo; basta uma página para contar. " +
            "Obras +18 podem não aparecer na lista pública do Pixiv."
        comparison = Comparison(name.ifEmpty { "Artista ${query.key}" }, query, gap, notes)
        url = query.address
        label = "Pixiv · " + (name.ifEmpty { query.key })
        omitted = 0
        say("")
        renderResults(animate = false)
    }

    private suspend fun compareBooru(api: IrisSource, query: ArtistQuery) {
        val posts = mutableListOf<IrisItem>()
        var before: Any? = null
        var filtered = 0
        var pages = 0
        var name = ""
        do {
            say("Lendo as obras no Danbooru… ${posts.size}")
            val page = api.scan(query.address, before, hideAdult, hideAi, deleted)
            posts += page.items
            filtered += page.omitted
            name = page.label.substringAfter("· ", name)
            before = page.next
            pages++
        } while (before != null && pages < 25)
        val notes = mutableListOf<String>()
        val artists = posts.flatMap { post -> post.artists.map { it.name } }.groupingBy { it }.eachCount()
        // Collaborations list other artists too; only the one present in most posts is this profile.
        val artist = setOfNotNull(artists.maxByOrNull { it.value }?.key)
        val onDrive = keptOnDrive(null, artist, notes)
        val onPhone = keptOnPhone(notes)
        say("Conferindo os arquivos…")
        val byName = BooruOwned(onPhone.map { it.name }, emptyList())
        val sizes = posts.filterNot { byName.has(it.postId, it.md5) }.mapNotNull { it.size.takeIf { size -> size > 0 } }.toSet()
        val inPhone = BooruOwned(onPhone.map { it.name }, phoneHashes(this, onPhone, sizes))
        val inDrive = BooruOwned(onDrive.map { it.name }, onDrive.mapNotNull { it.md5 })
        val distinct = posts.distinctBy { it.historyKey }
        val missing = distinct.filterNot { inDrive.has(it.postId, it.md5) || inPhone.has(it.postId, it.md5) }
        val latest = distinct.filterNot { it in missing }.maxOfOrNull { it.postId }
        val newer = if (latest == null) missing else missing.filter { it.postId > latest }
        val gap = ArtistGap(distinct.size, distinct.count { inDrive.has(it.postId, it.md5) },
            distinct.count { inPhone.has(it.postId, it.md5) }, missing.map { it.historyKey }, newer.map { it.historyKey })
        notes += "Confiro pelo número do post e pelo MD5, mesmo com o arquivo renomeado."
        if (before != null) notes += "Conferi apenas os ${distinct.size} posts mais recentes."
        if (filtered > 0) notes += "$filtered posts ficaram fora pelos filtros ou pela fonte."
        comparison = Comparison(name.replace('_', ' ').ifEmpty { "Artista" }, query, gap, notes, missing, newer)
        url = query.address
        label = "Danbooru · $name"
        omitted = 0
        say("")
        renderResults(animate = false)
    }

    private fun showMissing(found: Comparison, onlyNewer: Boolean) {
        selected.clear()
        items = emptyList()
        next = null
        omitted = 0
        listId++
        if (found.query.platform == ArtistPlatform.DANBOORU) {
            items = if (onlyNewer) found.newerPosts else found.missingPosts
            renderResults(animate = true)
        } else {
            val queue = WorkQueue((if (onlyNewer) found.gap.newer else found.gap.missing)
                .map { "https://www.pixiv.net/artworks/$it" })
            renderResults(animate = false)
            work("Buscando o que falta…", replace = true) {
                readQueue(queue)
                readRest()
            }
        }
    }

    /** Pixiv is read work by work, a few at a time. */
    private suspend fun readQueue(queue: WorkQueue) {
        val api = source ?: return
        val batch = queue.pages.take(WORKS_PER_STEP)
        var done = 0
        val list = listId
        val found = mutableListOf<IrisItem>()
        try {
            for (address in batch) {
                say("Buscando o que falta… ${done + 1} de ${batch.size}")
                try {
                    val page = api.scan(address, null, hideAdult, hideAi, deleted)
                    found += page.items
                    if (page.items.isEmpty()) omitted++
                } catch (error: NativeApiError) {
                    if (error.status != 403 && error.status != 404) throw error
                    omitted++
                }
                done++
            }
        } finally {
            if (list == listId) {
                val rest = queue.pages.drop(done)
                next = if (rest.isEmpty()) null else WorkQueue(rest)
                grow(found)
            }
        }
        say("")
    }

    private fun comparisonPanel(found: Comparison): View {
        val panel = alphaPanel(14)
        val gap = found.gap
        panel.addView(alphaText(found.query.platform.label + " · " + found.name, 17, weight = true).apply { alphaHeading() })
        val facts = listOf("Na fonte" to gap.total, "No Drive" to gap.onDrive, "No celular" to gap.onPhone,
            "Faltam" to gap.missing.size)
        for ((name, value) in facts) panel.alphaAdd(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(alphaText(name, 14, alphaSkin().muted), LinearLayout.LayoutParams(0, -2, 1f))
            addView(alphaText(value.toString(), 16, weight = true))
        }, 4)
        if (gap.missing.isEmpty()) {
            panel.alphaAdd(alphaText("✓ Você já tem tudo o que a fonte mostra.", 14, DONE_TONE, weight = true), 10)
        } else {
            if (gap.newer.isNotEmpty() && gap.newer.size < gap.missing.size) {
                panel.alphaAdd(alphaButton("Ver as novas (${gap.newer.size})", primary = true) { showMissing(found, true) }, 10)
                panel.alphaAdd(alphaButton("Ver tudo que falta (${gap.missing.size})") { showMissing(found, false) }, 8)
            } else {
                panel.alphaAdd(alphaButton("Ver o que falta (${gap.missing.size})", primary = true) {
                    showMissing(found, false)
                }, 10)
            }
        }
        for (note in found.notes) panel.alphaAdd(alphaText(note, 12, alphaSkin().muted), 8)
        return panel
    }

    private suspend fun read(address: String, before: Any?) {
        val api = source ?: return
        val page = api.scan(address, before, hideAdult, hideAi, deleted)
        if (before == null) {
            url = address
            selected.clear()
            items = page.items
            omitted = page.omitted
            // Later pages carry older posts, so only the first one says where following starts.
            follow = page.follow
        } else {
            omitted += page.omitted
        }
        label = page.label
        next = page.next
        canFavorite = page.canFavorite
        if (before == null) renderResults(animate = true) else grow(page.items)
    }

    /** Reads every remaining page, so selecting and saving cover the whole source, not only the first page. */
    private suspend fun readRest() {
        var marker = next ?: return
        reading = true
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        renderFooter()
        try {
            var pages = 0
            while (pages++ < PAGES_PER_RUN) {
                say("Lendo todas as ilustrações… ${images(items.size)}")
                if (marker is WorkQueue) readQueue(marker) else {
                    delay(1_100)
                    var attempt = 1
                    while (true) {
                        try {
                            read(url, marker)
                            break
                        } catch (error: NativeApiError) {
                            // The server sometimes runs out of resources for one page; asking again works.
                            if (error.status != 503 || attempt++ >= 3) throw error
                            delay(3_000)
                        }
                    }
                }
                marker = next ?: break
            }
            say("")
        } finally {
            reading = false
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            renderFooter()
        }
    }

    private fun countText() =
        images(items.size) + if (omitted > 0) " · $omitted fora pelos filtros ou pela fonte" else ""

    /** Adds what a later page brought, keeping the scroll position. */
    private fun grow(found: List<IrisItem>) {
        items = (items + found).distinctBy { it.historyKey }
        val list = listing
        if (list == null) {
            renderResults(animate = false)
            return
        }
        for (item in items) if (shown.add(item.historyKey)) list.alphaAdd(tile(item), 8)
        counted?.text = countText()
        renderActions()
        renderFooter()
    }

    private fun renderFooter() {
        val box = footer ?: return
        box.removeAllViews()
        if (reading) {
            box.alphaAdd(alphaText("Lendo todas as ilustrações… ${images(items.size)} até agora", 14,
                alphaSkin().accent), 8)
            box.alphaAdd(alphaButton("Parar") {
                cancelWork()
                say("Leitura interrompida.")
            }, 8)
            return
        }
        next?.let { marker ->
            val more = if (marker is WorkQueue) "Continuar lendo (${marker.pages.size} obras)" else "Continuar lendo"
            box.alphaAdd(alphaButton(more) { work("Lendo mais…") { readRest() } }, 8)
        }
        news?.let { latest ->
            box.alphaAdd(alphaButton("Marcar como vistas") {
                FollowStore(this).seen(latest)
                news = null
                listId++
                url = ""
                items = emptyList()
                next = null
                selected.clear()
                renderResults(animate = false)
                say("Novidades marcadas como vistas.")
            }, 8)
        }
    }

    private fun renderResults(animate: Boolean) {
        tiles.clear()
        shown.clear()
        listing = null
        counted = null
        footer = null
        results.removeAllViews()
        renderActions()
        if (url.isEmpty()) return
        comparison?.let { results.alphaAdd(comparisonPanel(it), 8) }
        if (comparison != null && items.isEmpty() && next == null && omitted == 0) return
        results.alphaAdd(alphaText(label, 19, weight = true).apply { alphaHeading() }, 8)
        counted = alphaText(countText(), 13, alphaSkin().muted).also { results.alphaAdd(it, 2) }
        follow?.let { results.alphaAdd(followButton(it), 8) }
        footer = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }.also { results.alphaAdd(it, 0) }
        renderFooter()
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        results.alphaAdd(list, 0)
        listing = list
        val views = mutableListOf<View>()
        for (item in items) {
            val tile = tile(item)
            views += tile
            shown += item.historyKey
            list.alphaAdd(tile, 8)
        }
        if (animate) alphaCascade(views.take(12), 35L)
    }

    /** The button itself shows the outcome: the status line is at the top, out of sight from here. */
    private fun followButton(row: Followed): View {
        if (FollowStore(this).all().any { it.url == row.url }) {
            return alphaButton("✓ Tag acompanhada · ver em Listas", action = ::showFollowing)
        }
        return alphaButton("Acompanhar esta tag") {
            val added = FollowStore(this).add(row)
            val message = if (added) "Agora acompanhando ${row.tag.replace('_', ' ')}. Veja as novidades em Listas."
                else "A lista chegou ao limite de $MAX_FOLLOWED tags."
            say(message)
            Toast.makeText(this, message, Toast.LENGTH_LONG).show()
            if (added) renderResults(animate = false)
        }
    }

    /** One line of facts per illustration. No thumbnail is requested, so long results stay light. */
    private fun tile(item: IrisItem): View {
        val check = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 14f
            setTextColor(alphaSkin().onAccent)
        }
        val marks = listOfNotNull("✓ no aparelho".takeIf { IrisTransfers.saved(this, item) },
            "✓ no Drive".takeIf { IrisTransfers.sent(this, item) },
            item.size.takeIf { it > 0 }?.let { android.text.format.Formatter.formatShortFileSize(this, it) })
        val text = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(alphaText(item.label, 14, weight = true).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
            if (marks.isNotEmpty()) addView(alphaText(marks.joinToString(" · "), 12, alphaSkin().muted))
        }
        val info = alphaText("ⓘ", 20, alphaSkin().accent).apply {
            gravity = Gravity.CENTER
            contentDescription = "Detalhes de ${item.label}"
            isFocusable = true
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener { details(item) }
        }
        val tile = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = alphaDp(56)
            setPadding(alphaDp(12), alphaDp(6), alphaDp(4), alphaDp(6))
            addView(check, LinearLayout.LayoutParams(alphaDp(26), alphaDp(26)))
            addView(text, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = alphaDp(12) })
            addView(info, LinearLayout.LayoutParams(alphaDp(48), alphaDp(48)))
            isFocusable = true
            setOnClickListener { toggle(item) }
        }
        tiles[item.historyKey] = tile to check
        paint(item)
        return tile
    }

    private fun toggle(item: IrisItem) {
        if (item.token.isEmpty()) {
            say("Este item não tem um original disponível.")
            return
        }
        if (!selected.remove(item.historyKey)) selected += item.historyKey
        paint(item)
        renderActions()
    }

    private fun paint(item: IrisItem) {
        val (tile, check) = tiles[item.historyKey] ?: return
        val on = item.historyKey in selected
        check.text = if (on) "✓" else ""
        check.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(if (on) alphaSkin().accent else alphaSkin().background)
            setStroke(alphaDp(2), alphaSkin().accent)
        }
        check.visibility = if (item.token.isEmpty()) View.GONE else View.VISIBLE
        tile.contentDescription = item.label + if (on) ", selecionada" else ", não selecionada"
        tile.background = alphaBackground(alphaSkin().card, AlphaShape.CONTROL, if (on) alphaSkin().accent else alphaSkin().rule)
    }

    private fun chosen() = items.filter { it.historyKey in selected }

    private fun renderActions() {
        actions.removeAllViews()
        if (items.isEmpty()) return
        val available = items.filter { it.token.isNotEmpty() }
        val all = available.isNotEmpty() && selected.size >= available.size
        val count = selected.size
        val chips = mutableListOf<View>(alphaChip(if (all) "Limpar seleção" else "Selecionar tudo", false) {
            if (all) selected.clear() else selected.addAll(available.map { it.historyKey })
            items.forEach(::paint)
            renderActions()
        })
        if (count > 0) {
            chips += alphaChip("Salvar no celular ($count)", true) { save(chosen()) }
            chips += alphaChip("Baixar ZIP ($count)", true) { pickZip(chosen()) }
            val archivable = chosen().count { it.archivable }
            if (archivable > 0) chips += alphaChip("Enviar ao Drive ($archivable)", true) {
                send(chosen().filter { it.archivable })
            }.tone(DRIVE_TONE)
        }
        actions.alphaAdd(alphaChips(chips))
        if (count > 0) actions.alphaAdd(alphaText("Destino no celular: ${destinationName()}", 12, alphaSkin().muted).apply {
            setPadding(0, alphaDp(8), 0, alphaDp(8))
            isFocusable = true
            accessibilityDelegate = alphaButtonAccessibility
            setOnClickListener { pickFolder() }
        })
    }

    /** The chosen folder, or the library folder already granted for organizing. */
    private fun destination(): Uri? {
        val shaft = getSharedPreferences("shaft", Context.MODE_PRIVATE)
        val saved = preferences.getString("destination", null)
            ?: shaft.getString("folder", null) ?: shaft.getString("pictures", null) ?: return null
        val tree = Uri.parse(saved)
        return tree.takeIf { uri ->
            contentResolver.persistedUriPermissions.any { it.uri == uri && it.isWritePermission }
        }
    }

    private fun destinationName(): String {
        val tree = destination() ?: return "escolher pasta (toque aqui)"
        return DocumentsContract.getTreeDocumentId(tree).substringAfter(':').ifEmpty { "armazenamento" } + " · alterar"
    }

    private fun save(list: List<IrisItem>) {
        val tree = destination()
        val api = source ?: return
        if (tree == null) {
            awaitingSave = list
            pickFolder()
            return
        }
        offerLibraryNotifications()
        IrisTransfers.save(this, api, list, tree)
    }

    private fun send(list: List<IrisItem>) {
        val api = source ?: return
        val target = drive ?: return
        AlertDialog.Builder(this).setTitle("Enviar ${images(list.size)} ao Drive?")
            .setMessage("Cada uma vai para a pasta do artista em Illusts/Danbooru ou Illusts/Shaft. " +
                "Arquivos com o mesmo nome não são duplicados.")
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Enviar") { _, _ ->
                offerLibraryNotifications()
                IrisTransfers.send(this, api, target, list)
            }.show()
    }

    @Suppress("DEPRECATION")
    private fun pickFolder() {
        startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), PICK_FOLDER)
    }

    @Deprecated("Result from the system folder picker.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == CREATE_ZIP) {
            val pending = awaitingZip
            awaitingZip = emptyList()
            val target = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" } ?: return
            val api = source
            if (api != null && pending.isNotEmpty()) IrisTransfers.zip(this, api, pending, target)
            else say("A seleção se perdeu. Selecione as imagens novamente.")
            return
        }
        if (requestCode != PICK_FOLDER) return
        val pending = awaitingSave
        awaitingSave = emptyList()
        val tree = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" } ?: return
        try {
            contentResolver.takePersistableUriPermission(tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        } catch (_: SecurityException) {
            say("O Android não liberou a escrita nessa pasta. Escolha outra.")
            return
        }
        preferences.edit().putString("destination", tree.toString()).apply()
        say("Pasta de destino definida.")
        renderActions()
        if (pending.isNotEmpty()) save(pending)
    }

    private fun pickZip(chosen: List<IrisItem>) {
        awaitingZip = chosen.filter { it.token.isNotEmpty() }
        val name = cleanDocumentName("iris-" + label.replace(Regex("[^\\p{L}\\p{N}]+"), "-").trim('-').take(80) + ".zip")
        runCatching {
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/zip").putExtra(Intent.EXTRA_TITLE, name), CREATE_ZIP)
        }.onFailure { say("O seletor de arquivos do Android está indisponível.") }
    }

    private fun details(item: IrisItem) {
        val text = listOfNotNull(
            item.artists.joinToString { it.name.replace('_', ' ') }.takeIf { it.isNotEmpty() }?.let { "Autoria: $it" },
            item.size.takeIf { it > 0 }?.let { android.text.format.Formatter.formatShortFileSize(this, it) },
            "Conteúdo adulto".takeIf { item.adult }, "Gerada por IA".takeIf { item.ai },
            item.page.takeIf { it.isNotEmpty() },
        ).joinToString("\n")
        val choices = mutableListOf<Pair<String, () -> Unit>>()
        if (item.token.isNotEmpty()) {
            choices += "Ver a imagem" to { show(item) }
            choices += "Salvar no celular" to { save(listOf(item)) }
            if (item.archivable) choices += "Enviar ao Drive" to { send(listOf(item)) }
            choices += "Identificar personagem" to { identify(item) }
            item.artists.singleOrNull()?.let { artist ->
                val query = when (item.platform) {
                    "pixiv" -> artistQuery(artist.id)
                    "danbooru" -> artistQuery(artist.name)
                    else -> null
                }
                if (query != null) choices += "Comparar este artista" to { compare(query) }
            }
            if (canFavorite && item.platform == "danbooru") choices += "Favoritar no Danbooru" to { favorite(item) }
        }
        if (item.page.startsWith("https://")) choices += "Abrir a página original" to { openExternalBrowser(Uri.parse(item.page)) }
        val view = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(alphaDp(20), alphaDp(8), alphaDp(20), 0)
            addView(alphaText(text, 14, alphaSkin().muted))
        }
        lateinit var dialog: AlertDialog
        for ((name, action) in choices) view.alphaAdd(alphaButton(name) { dialog.dismiss(); action() }, 8)
        dialog = AlertDialog.Builder(this).setTitle(item.label)
            .setView(android.widget.ScrollView(this).apply { addView(view) })
            .setNegativeButton("Fechar", null).create()
        dialog.show()
    }

    private fun show(item: IrisItem) = work("Baixando o original…", replace = true) {
        val file = source?.original(item) ?: return@work
        val bitmap = Thumbnails.decode(file.bytes, resources.displayMetrics.widthPixels)
        if (bitmap == null) {
            say("Este aparelho não consegue exibir o formato. Salve o arquivo para abrir em outro app.")
            return@work
        }
        say("")
        AlertDialog.Builder(this).setTitle(item.label)
            .setView(ImageView(this).apply {
                setImageBitmap(bitmap)
                adjustViewBounds = true
                contentDescription = item.label
            })
            .setNegativeButton("Fechar", null).setPositiveButton("Salvar") { _, _ -> save(listOf(item)) }.show()
    }

    private fun identify(item: IrisItem) = work("Identificando…", replace = true) {
        val answer = source?.identify(item) ?: return@work
        say("")
        AlertDialog.Builder(this).setTitle("Identificação").setMessage(answer).setPositiveButton("Fechar", null).show()
    }

    private fun favorite(item: IrisItem) = work("Favoritando…", replace = true) {
        source?.favorite(item)
        say("Favoritado no Danbooru.")
    }

    private fun renderTransfer(state: IrisTransfers.State) {
        transfer.removeAllViews()
        if (state.running) {
            transfer.alphaAdd(progressPanel(state))
        } else if (state.notice.isNotEmpty()) {
            transfer.alphaAdd(noticePanel(state))
        }
        if (state.finished != finishedSeen) {
            finishedSeen = state.finished
            selected.clear()
            if (items.isNotEmpty()) renderResults(animate = false)
        }
    }

    /** A filled button in one of the fixed meanings: blue for the Drive, amber for pause. */
    private fun TextView.tone(color: Int) = apply {
        setTextColor(TONE_TEXT)
        background = alphaRipple(color, AlphaShape.CONTROL, ripple = Color.argb(44, 0, 0, 0))
    }

    /** Steps, one large count, one bar and the file being handled, readable at a glance. */
    private fun progressPanel(state: IrisTransfers.State): View {
        val panel = alphaPanel(14)
        val color = if (state.drive) DRIVE_TONE else alphaSkin().accent
        panel.addView(alphaText("● " + state.label, 13, color, weight = true))
        panel.alphaAdd(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            addView(alphaText(state.done.toString(), 34, weight = true))
            addView(alphaText(" de ${state.total}", 16, alphaSkin().muted))
        }, 4)
        panel.alphaAdd(ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = state.total
            progress = state.done
            progressTintList = ColorStateList.valueOf(color)
            contentDescription = "${state.label}: ${state.done} de ${state.total}"
        }, 6)
        if (state.current.isNotEmpty()) panel.alphaAdd(alphaText(state.current, 12, alphaSkin().muted).apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.MIDDLE
        }, 4)
        panel.alphaAdd(alphaButton("❚❚  Pausar") { IrisTransfers.cancel() }.tone(WARN_TONE), 10)
        return panel
    }

    /** The result of a batch: a title and colour for how it ended, one fact per line. */
    private fun noticePanel(state: IrisTransfers.State): View {
        val (title, color) = when (state.outcome) {
            IrisTransfers.Outcome.DONE -> "✓ Concluído" to DONE_TONE
            IrisTransfers.Outcome.PAUSED -> "❚❚ Pausado" to WARN_TONE
            IrisTransfers.Outcome.PARTIAL -> "! Atenção" to WARN_TONE
            IrisTransfers.Outcome.NONE -> "Aguarde" to WARN_TONE
        }
        val panel = alphaPanel(14)
        panel.addView(alphaText(title, 13, color, weight = true))
        for (line in state.notice.split(" · ")) panel.alphaAdd(alphaText(line, 14), 2)
        return panel
    }

    private companion object {
        const val PICK_FOLDER = 501
        const val CREATE_ZIP = 502
        const val WORKS_PER_STEP = 8
        /** One tap reads at most this many pages (about 2,000 images), so a huge tag cannot run away. */
        const val PAGES_PER_RUN = 50
        val DRIVE_TONE = 0xFF7FB2FF.toInt()
        val WARN_TONE = 0xFFF6CB73.toInt()
        val DONE_TONE = 0xFF8FE0A0.toInt()
        val TONE_TEXT = 0xFF1B102D.toInt()
    }
}
