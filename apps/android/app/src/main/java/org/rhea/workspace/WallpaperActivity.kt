package org.rhea.workspace

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.text.InputType
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import java.io.IOException
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** One image per character, for the phone and for the tablet, taken only from files the person owns. */
class WallpaperActivity : ModuleScreen() {
    private class Choice(val device: WallDevice, val character: String, val image: WallImage,
        val others: List<WallImage>)

    private var source: IrisSource? = null
    private var drive: NativeDrive? = null
    private var fromDrive = true
    private var fromPhone = false
    private var game = "wuthering_waves"
    private var account = ""
    private val choices = mutableListOf<Choice>()
    private lateinit var sentence: android.widget.EditText
    private lateinit var phoneCount: android.widget.EditText
    private lateinit var tabletCount: android.widget.EditText
    private lateinit var names: android.widget.EditText
    private lateinit var options: LinearLayout
    private lateinit var results: LinearLayout

    private val preferences get() = getSharedPreferences("iris", MODE_PRIVATE)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.IRIS, "Wallpapers", "Uma imagem por personagem, para o celular e o tablet")
        source = access?.let(::IrisSource)
        drive = workspace?.let { NativeDrive(applicationContext, it) }

        options = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(options, 12)
        sentence = alphaField("Peça como quiser: 15 para o celular e 10 para o tablet, de Genshin").apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            minLines = 2
        }
        body.alphaAdd(sentence, 8)
        fun number(hint: String) = alphaField(hint).apply {
            inputType = InputType.TYPE_CLASS_NUMBER
            setText("15")
        }
        phoneCount = number("Celular")
        tabletCount = number("Tablet")
        body.alphaAdd(LinearLayout(this).apply {
            fun column(title: String, field: View, start: Int) = addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(alphaText(title, 12, alphaSkin().muted))
                alphaAdd(field, 4)
            }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = alphaDp(start) })
            column("Celular", phoneCount, 0)
            column("Tablet", tabletCount, 10)
        }, 10)
        names = alphaField("Só estas personagens (separadas por vírgula)")
        body.alphaAdd(names, 8)
        body.alphaAdd(alphaButton("Escolher", primary = true, action = ::choose), 10)
        results = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(results, 8)
        renderOptions()
    }

    private fun renderOptions() {
        options.removeAllViews()
        options.alphaAdd(alphaChips(listOf(
            alphaChip("Drive", fromDrive) { fromDrive = !fromDrive || !fromPhone; renderOptions() },
            alphaChip("Celular e tablet", fromPhone) { fromPhone = !fromPhone || !fromDrive; renderOptions() },
            alphaChip("Escolher pasta", false, ::pickFolder),
        )))
    }

    private fun pickFolder() {
        runCatching {
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION),
                PICK_FOLDER)
        }.onFailure { say("O seletor de arquivos do Android está indisponível.") }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" } ?: return
        if (requestCode == PICK_FOLDER) {
            try {
                contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: SecurityException) {
                say("O Android não liberou essa pasta. Escolha outra.")
                return
            }
            preferences.edit().putString("wallpapers", uri.toString()).apply()
            fromPhone = true
            renderOptions()
            say("Pasta de imagens definida.")
        } else if (requestCode == CREATE_ZIP) {
            save(uri)
        }
    }

    private fun phoneTrees(): List<Uri> {
        val shaft = getSharedPreferences("shaft", MODE_PRIVATE)
        val readable = contentResolver.persistedUriPermissions.filter { it.isReadPermission }.map { it.uri }.toSet()
        return listOfNotNull(preferences.getString("wallpapers", null), preferences.getString("destination", null),
            shaft.getString("folder", null), shaft.getString("pictures", null)).distinct().map(Uri::parse)
            .filter { it in readable }
    }

    /** Only the header of each picture is read, for its pixel size. */
    private suspend fun phoneFiles(): List<WallFile> {
        val trees = phoneTrees()
        if (trees.isEmpty()) throw IOException("Toque em Escolher pasta para liberar as imagens do aparelho.")
        val images = phoneImages(this, trees).first
        return withContext(Dispatchers.IO) {
            images.mapIndexedNotNull { index, file ->
                ensureActive()
                if (index % 100 == 0) withContext(Dispatchers.Main) {
                    say("Lendo imagens do aparelho… ${index + 1} de ${images.size}")
                }
                val address = DocumentsContract.buildDocumentUriUsingTree(file.tree, file.id)
                val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                runCatching {
                    contentResolver.openInputStream(address)?.use { BitmapFactory.decodeStream(it, null, size) }
                }
                if (size.outWidth <= 0 || size.outHeight <= 0) null
                else WallFile(address.toString(), file.name, file.id.substringBeforeLast('/').substringAfterLast('/')
                    .substringAfter(':'), size.outWidth, size.outHeight, false)
            }
        }
    }

    private fun choose() {
        getSystemService(android.view.inputmethod.InputMethodManager::class.java)
            .hideSoftInputFromWindow(names.windowToken, 0)
        sentence.text.toString().trim().takeIf(String::isNotEmpty)?.let { text ->
            val request = parseWallRequest(text)
            game = request.work
            phoneCount.setText(request.phone.toString())
            tabletCount.setText(request.tablet.toString())
        }
        fun count(field: android.widget.EditText) = (field.text.toString().toIntOrNull() ?: 0).coerceIn(0, MAX_PER_DEVICE)
        val need = mutableMapOf(WallDevice.PHONE to count(phoneCount), WallDevice.TABLET to count(tabletCount))
        work("Procurando imagens…", replace = true) {
            val api = source ?: return@work
            choices.clear()
            render()
            val files = mutableListOf<WallFile>()
            if (fromDrive) {
                val target = drive ?: return@work
                val (owner, found) = IrisDrive(target).illustrations { folder, total ->
                    say("Lendo $folder… $total imagens")
                }
                account = owner
                files += found
            }
            if (fromPhone) files += phoneFiles()
            if (files.isEmpty()) throw IOException("Não foram encontradas imagens nas fontes selecionadas.")
            say("Conferindo seus favoritos e os metadados…")
            var incomplete = false
            var known = emptyList<WallCharacter>()
            var liked = emptySet<String>()
            try {
                api.wallpaperCharacters(game).let { known = it.first; liked = it.second }
            } catch (error: NativeApiError) {
                if (error.status == 401) throw error
                incomplete = true
            }
            val characters = wantedCharacters(names.text.toString(), known)
            if (characters.isEmpty()) throw IOException("Não há personagens reconhecidas. Informe os nomes e tente novamente.")
            val eligible = files.filter { file -> WallDevice.values().any { it.fits(file.width, file.height) } }
            val posts = mutableMapOf<String, WallPost>()
            val ids = eligible.mapNotNull { booruId(it.name) }.distinct()
            for ((index, batch) in ids.chunked(100).withIndex()) {
                say("Lendo as etiquetas do Danbooru… ${index * 100} de ${ids.size}")
                try {
                    posts += api.wallpaperPosts(batch)
                } catch (error: NativeApiError) {
                    if (error.status == 401) throw error
                    incomplete = true
                    break
                }
                delay(1000)
            }
            val pixiv = mutableMapOf<String, WallPixiv>()
            var found = wallCandidates(files, characters, posts, pixiv, liked)
            fun short() = WallDevice.values().any { found.groups.getValue(it).size < need.getValue(it) }
            val matched = found.groups.values.flatMap { it.values }.flatten().map { it.file.id }.toSet()
            // Only a few works the names do not explain are looked up, not the whole library.
            val works = eligible.filter { it.id !in matched && booruId(it.name) == null }
                .mapNotNull { artworkId(it.name) }.distinct().take(LOOKUPS)
            for ((index, id) in works.withIndex()) {
                if (!short()) break
                say("Reconhecendo metadados do Pixiv… ${index + 1} de ${works.size}")
                try {
                    pixiv[id] = api.wallpaperPixiv(id)
                } catch (error: NativeApiError) {
                    if (error.status != 404) { incomplete = true; break }
                }
                if ((index + 1) % 5 == 0 || index == works.lastIndex) {
                    found = wallCandidates(files, characters, posts, pixiv, liked)
                }
                delay(1100)
            }
            found = wallCandidates(files, characters, posts, pixiv, liked)
            for (character in characterOrder(characters, found)) {
                for (device in WallDevice.values()) {
                    val list = found.groups.getValue(device)[character.name] ?: continue
                    if (need.getValue(device) == 0) continue
                    need[device] = need.getValue(device) - 1
                    choices += Choice(device, character.name, list.first(), list.drop(1))
                }
            }
            render()
            val missing = WallDevice.values().filter { need.getValue(it) > 0 }
                .joinToString(" e ") { "${need.getValue(it)} ${it.label}" }
            say("${choices.size} imagens escolhidas entre ${files.size} arquivos." +
                (if (missing.isNotEmpty()) " Faltaram $missing." else "") +
                (if (found.unnamed > 0) " ${found.unnamed} no formato certo sem uma única personagem reconhecível." else "") +
                if (incomplete) " Alguns metadados estão indisponíveis." else "")
        }
    }

    private fun render() {
        results.removeAllViews()
        if (choices.isEmpty()) return
        results.alphaAdd(alphaButton("Baixar ZIP (${choices.size})", primary = true, action = ::pickZip), 8)
        for (device in WallDevice.values()) {
            val group = choices.filter { it.device == device }
            if (group.isEmpty()) continue
            results.alphaAdd(alphaText(device.folder, 19, weight = true).apply { alphaHeading() }, 12)
            for (choice in group) results.alphaAdd(card(choice), 8)
        }
    }

    private fun card(choice: Choice): View {
        val panel = alphaPanel(12)
        val picture = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = choice.character
        }
        panel.addView(picture, LinearLayout.LayoutParams(-1, alphaDp(if (choice.device == WallDevice.PHONE) 260 else 180)))
        val file = choice.image.file
        Thumbnails.load(scope, picture, "wall:${file.id}:${file.version}", alphaDp(260)) { preview(file) }
        panel.alphaAdd(alphaText(choice.character + if (choice.image.favorite) " ★" else "", 15, weight = true), 6)
        panel.alphaAdd(alphaText((if (file.drive) "Drive" else "Aparelho") + " · " + choice.image.rating.label, 12,
            alphaSkin().muted), 2)
        val actions = mutableListOf<View>()
        if (choice.others.isNotEmpty()) actions += alphaChip("Trocar", false) {
            val at = choices.indexOf(choice)
            if (at >= 0) {
                choices[at] = Choice(choice.device, choice.character, choice.others.first(),
                    choice.others.drop(1) + choice.image)
                render()
            }
        }
        actions += alphaChip("Tirar", false) { choices.remove(choice); render() }
        panel.alphaAdd(alphaChips(actions), 6)
        return panel
    }

    private suspend fun preview(file: WallFile): ByteArray =
        if (file.drive) requireNotNull(drive).access.bytes(
            "/api/rhea/mobile-drive-image?id=${Uri.encode(file.id)}", limit = 12 * 1024 * 1024).bytes
        else withContext(Dispatchers.IO) {
            contentResolver.openInputStream(Uri.parse(file.id))?.use { stream ->
                stream.readBytes()
            } ?: throw IOException("Arquivo indisponível.")
        }

    private fun pickZip() {
        runCatching {
            startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/zip").putExtra(Intent.EXTRA_TITLE, "Wallpapers ${game.replace('_', ' ')
                    .replace(Regex("[^\\p{L}\\p{N} ]+"), " ").trim()}.zip"), CREATE_ZIP)
        }.onFailure { say("O seletor de arquivos do Android está indisponível.") }
    }

    private fun save(target: Uri) {
        val chosen = choices.toList()
        if (chosen.isEmpty()) {
            say("A seleção se perdeu. Toque em Escolher novamente.")
            return
        }
        work("Montando o ZIP…", replace = true) {
            val paths = mutableSetOf<String>()
            val origins = StringBuilder()
            var saved = 0
            var complete = false
            try {
                val zip = withContext(Dispatchers.IO) {
                    ZipOutputStream(contentResolver.openOutputStream(target, "wt")
                        ?: throw IOException("O local escolhido não está disponível."))
                }
                zip.setLevel(Deflater.NO_COMPRESSION)
                zip.use {
                    for ((index, choice) in chosen.withIndex()) {
                        say("Baixando ${index + 1} de ${chosen.size}: ${choice.character}…")
                        val file = choice.image.file
                        val stem = "${choice.device.folder}/${cleanDocumentName(choice.character.replace('/', '_')).take(40)}" +
                            " - ${cleanDocumentName(file.name).takeLast(100)}"
                        var path = stem
                        var copy = 2
                        // The same character can repeat a file name across folders.
                        while (!paths.add(path.lowercase())) {
                            path = "${choice.device.folder}/${copy++}/" + stem.substringAfter('/')
                        }
                        var opened = false
                        fun write(input: java.io.InputStream) {
                            zip.putNextEntry(ZipEntry(path))
                            opened = true
                            input.copyTo(zip)
                            zip.closeEntry()
                        }
                        if (file.drive) {
                            val query = Uri.Builder().appendQueryParameter("id", file.id).build().encodedQuery
                            requireNotNull(access).download("/api/rhea/mobile-drive-download?$query", account, ::write)
                        } else withContext(Dispatchers.IO) {
                            contentResolver.openInputStream(Uri.parse(file.id))?.use(::write)
                                ?: throw IOException("Arquivo indisponível.")
                        }
                        if (opened) saved++
                        val post = booruId(file.name)
                        origins.append(path).append("\n  ").append(if (file.drive) "Drive" else "Aparelho").append(": ")
                            .append(file.folder).append('/').append(file.name)
                            .append("\n  Classificação: ").append(choice.image.rating.label)
                        if (post != null) origins.append("\n  https://danbooru.donmai.us/posts/").append(post)
                        else choice.image.pixiv?.let { origins.append("\n  https://www.pixiv.net/artworks/").append(it) }
                        origins.append("\n\n")
                    }
                    withContext(Dispatchers.IO) {
                        zip.putNextEntry(ZipEntry("origens.txt"))
                        zip.write(origins.toString().toByteArray())
                        zip.closeEntry()
                    }
                }
                complete = true
            } finally {
                // A ZIP that stopped halfway cannot be trusted, so it does not stay behind.
                if (!complete) runCatching { DocumentsContract.deleteDocument(contentResolver, target) }
            }
            say("ZIP pronto com ${counted(saved, "imagem", "imagens")}.")
        }
    }

    private companion object {
        const val PICK_FOLDER = 601
        const val CREATE_ZIP = 602
        const val LOOKUPS = 60
    }
}
