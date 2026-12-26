package org.rhea.workspace

import android.content.ContentResolver
import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.IOException
import java.io.InputStream
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

internal data class ShaftDocument(
    val id: String,
    val name: String,
    val mime: String,
    val flags: Int,
    val size: Long?,
    val modified: Long?,
) {
    val directory get() = mime == Document.MIME_TYPE_DIR
    val movable get() = flags and Document.FLAG_SUPPORTS_MOVE != 0
    val renamable get() = flags and Document.FLAG_SUPPORTS_RENAME != 0
}

/** A file that has identical twins; [folder] is its artist folder, or null in the selected folder. */
internal data class ShaftCopy(val id: String, val name: String, val size: Long, val folder: String?)

internal data class ShaftScan(
    val documents: Map<String, ShaftDocument>,
    val entries: List<ShaftEntry>,
    val pause: String?,
    val treeUri: String,
    val sourceId: String,
    val legacyLayout: Boolean,
    val sourceLabel: String,
    val destinationLabel: String,
    /** Sets of identical files, each with the one worth keeping first. */
    val duplicates: List<List<ShaftCopy>> = emptyList(),
) {
    val ready = entries.filter { it.disposition == ShaftDisposition.READY }
}

internal data class ShaftOutcome(
    val moved: Int,
    val conflicts: Int,
    val failed: Int,
    val paused: Boolean = false,
)

internal class ShaftStorage(private val context: Context, private val tree: Uri) {
    private val resolver: ContentResolver get() = context.contentResolver
    private val root: String

    init {
        require(tree.scheme == "content" && !tree.authority.isNullOrBlank() && DocumentsContract.isTreeUri(tree)) {
            "Escolha uma pasta pelo seletor de armazenamento do Android."
        }
        root = DocumentsContract.getTreeDocumentId(tree)
    }

    suspend fun scan(shouldPause: () -> Boolean, onPhase: (ShaftScanPhase, Int?) -> Unit,
        onProgress: suspend (Int, Int) -> Unit): ShaftScan = withContext(Dispatchers.IO) {
        onPhase(ShaftScanPhase.READING, null)
        val layout = layout()
        val files = layout.sourceChildren.filter { !it.directory && isShaftImage(it.name) }
        onPhase(ShaftScanPhase.INDEXING, files.size)
        val wanted = files.mapNotNull { artworkId(it.name) }.toSet()
        val destinationChildren = if (layout.legacy) {
            directory(layout.rootChildren, "Shaft")?.let { directory(children(it.id), "Illusts") }
                ?.let { children(it.id) }.orEmpty()
        } else layout.sourceChildren
        val folders = mutableMapOf<String, MutableList<String>>()
        val titles = mutableMapOf<String, Set<String>>()
        val authors = mutableMapOf<String, MutableSet<String>>()
        val organized = mutableListOf<ShaftDocument>()
        val artistOf = mutableMapOf<String, String>()
        // Each artist folder is one provider query; reading a few at a time is what makes large libraries open fast.
        val artistFolders = destinationChildren.filter { artistId(it.name) != null }
        val gate = Semaphore(6)
        val listed = coroutineScope {
            artistFolders.filter { it.directory }
                .map { folder -> async { folder.id to gate.withPermit { children(folder.id) } } }
                .awaitAll().toMap()
        }
        for (folder in artistFolders) {
            val owner = artistId(folder.name) ?: continue
            // A file with the advertised folder's name also occupies this destination.
            folders.getOrPut(owner) { mutableListOf() }.add(folder.name)
            if (!folder.directory) {
                titles[folder.name] = files.map { it.name.lowercase(Locale.ROOT) }.toSet()
                continue
            }
            val contents = listed.getValue(folder.id)
            titles[folder.name] = contents.map { it.name.lowercase(Locale.ROOT) }.toSet()
            for (item in contents) {
                if (!item.directory && isShaftImage(item.name)) {
                    organized.add(item)
                    artistOf[item.id] = folder.name
                }
                val work = if (item.directory) null else artworkId(item.name)
                if (work != null && work in wanted) authors.getOrPut(work) { mutableSetOf() }.add(owner)
            }
        }
        val metadataWanted = files.mapNotNull { manualPixivName(it.name)?.work }.toSet()
        onPhase(ShaftScanPhase.METADATA, files.size)
        val lookup = resolveShaftAuthors(context, (wanted - authors.keys) + metadataWanted, shouldPause, metadataWanted, onProgress)
        onPhase(ShaftScanPhase.COMPARING, files.size)
        val scanContext = currentCoroutineContext()
        val identical = identicalGroups(files, organized, ShaftDocument::name, ShaftDocument::size) { file ->
            scanContext.ensureActive()
            hashOf(file.id)
        }
        val copies = redundantNames(identical, ShaftDocument::name)
        onPhase(ShaftScanPhase.PAGES, files.size)
        val unnamed = files.mapNotNull { file ->
            val manual = manualPixivName(file.name)
            val pages = manual?.let { lookup.authors[it.work]?.pageCount } ?: 0
            if (manual == null || manual.page != null || pages < 2 || file.name in copies) return@mapNotNull null
            val bounds = imageBounds(file) ?: return@mapNotNull null
            LocalImage(file.name, manual.work, bounds.first, bounds.second, file.size)
        }
        val pages = resolveShaftPages(context, unnamed, shouldPause, onProgress)
        onPhase(ShaftScanPhase.PLANNING, files.size)
        val index = ShaftIndex(folders, titles, authors)
        val sameName = files.groupingBy { it.name.lowercase(Locale.ROOT) }.eachCount()
        val entries = planShaftFiles(files.map(ShaftDocument::name).sorted(), index, lookup.authors, lookup.unavailable, normalizeManual = true,
            pages = pages, duplicates = copies, keepUncertainName = true)
            .map { entry -> if (sameName.getValue(entry.name.lowercase(Locale.ROOT)) > 1)
                entry.copy(disposition = ShaftDisposition.COLLISION) else entry }
        ShaftScan(files.associateBy(ShaftDocument::name), entries, lookup.pause, tree.toString(),
            layout.sourceId, layout.legacy, layout.sourceLabel, layout.destinationLabel,
            identical.map { group ->
                group.map { ShaftCopy(it.item.id, it.item.name, it.item.size ?: 0, artistOf[it.item.id]) }
            }.sortedBy { it.first().name.lowercase(Locale.ROOT) })
    }

    private fun hashOf(id: String): String? =
        runCatching { resolver.openInputStream(document(id))?.use(::contentHash) }.getOrNull()

    /**
     * Permanently deletes the chosen copies. Each one goes only after a copy that stays has just been
     * read again and found identical, so the last copy of a picture can never be removed here.
     */
    suspend fun deleteCopies(groups: List<List<ShaftCopy>>, chosen: Set<String>, shouldPause: () -> Boolean,
        onProgress: suspend (Int, Int) -> Unit): ShaftOutcome = withContext(Dispatchers.IO) {
        val total = groups.sumOf { group -> group.count { it.id in chosen } }
        var deleted = 0
        var failed = 0
        var done = 0
        for (group in groups) {
            val (leaving, staying) = group.partition { it.id in chosen }
            if (leaving.isEmpty()) continue
            val kept = staying.mapNotNullTo(mutableSetOf()) { hashOf(it.id) }
            for (copy in leaving) {
                currentCoroutineContext().ensureActive()
                if (shouldPause()) return@withContext ShaftOutcome(deleted, 0, failed, paused = true)
                val hash = hashOf(copy.id)
                if (hash != null && hash in kept && delete(copy.id)) deleted++ else failed++
                onProgress(++done, total)
            }
        }
        ShaftOutcome(deleted, 0, failed)
    }

    private fun imageBounds(file: ShaftDocument): Pair<Int, Int>? = runCatching {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(document(file.id))?.use { BitmapFactory.decodeStream(it, null, options) }
        (options.outWidth to options.outHeight).takeIf { it.first > 0 && it.second > 0 }
    }.getOrNull()

    /** The chosen folder's own name, for messages. */
    fun label(): String = query(document(root)).firstOrNull()?.name ?: "pasta escolhida"

    /** Every image in the chosen folder, organized or not. Folders of one level are read side by side. */
    suspend fun illustrations(onFound: (Int) -> Unit = {}): List<LocalArtwork> = withContext(Dispatchers.IO) {
        val found = mutableListOf<LocalArtwork>()
        var level = listOf(root to label())
        val seen = mutableSetOf(root)
        val gate = Semaphore(6)
        while (level.isNotEmpty()) {
            val listed = coroutineScope {
                level.map { (id, folder) -> async { folder to gate.withPermit { children(id) } } }.awaitAll()
            }
            val next = mutableListOf<Pair<String, String>>()
            for ((folder, items) in listed) {
                for (item in items) {
                    if (item.directory) {
                        if (!item.name.startsWith(".") && seen.add(item.id)) next.add(item.id to item.name)
                    } else if (isShaftImage(item.name) && (item.size ?: 0) > 0) {
                        found.add(LocalArtwork(item.id, folder, item.name, requireNotNull(item.size), item.modified ?: 0))
                    }
                }
            }
            onFound(found.size)
            level = next
        }
        found
    }

    fun open(id: String): InputStream? = resolver.openInputStream(document(id))

    fun delete(id: String): Boolean = runCatching { DocumentsContract.deleteDocument(resolver, document(id)) }
        .getOrDefault(false)

    suspend fun apply(
        scan: ShaftScan,
        shouldPause: () -> Boolean,
        onProgress: suspend (Int, Int) -> Unit,
    ): ShaftOutcome =
        withContext(Dispatchers.IO) {
            val layout = checkedLayout(scan)
            val current = layout.sourceChildren.associateBy(ShaftDocument::name).toMutableMap()
            val names = layout.sourceChildren.groupingBy { it.name.lowercase(Locale.ROOT) }.eachCount().toMutableMap()
            val destination = if (layout.legacy) {
                val shaft = directory(layout.rootChildren, "Shaft") ?: createDirectory(root, "Shaft")
                (directory(children(shaft.id), "Illusts") ?: createDirectory(shaft.id, "Illusts")).id
            } else root
            val existing = children(destination)
            val byArtist = existing.filter { artistId(it.name) != null }.groupBy { artistId(it.name) }
            var moved = 0
            var conflicts = 0
            var failed = 0
            var done = 0
            for ((name, entries) in scan.ready.groupBy { requireNotNull(it.folder) }) {
                currentCoroutineContext().ensureActive()
                if (shouldPause()) break
                val sameArtist = byArtist[artistId(name)].orEmpty()
                if (sameArtist.isNotEmpty() && (sameArtist.size != 1 || sameArtist.single().name != name)) {
                    conflicts += entries.size
                    done += entries.size
                    onProgress(done, scan.ready.size)
                    continue
                }
                val target = try {
                    directory(existing, name) ?: createDirectory(destination, name)
                } catch (_: IOException) {
                    failed += entries.size
                    done += entries.size
                    onProgress(done, scan.ready.size)
                    continue
                }
                val occupied = children(target.id).mapTo(mutableSetOf()) { it.name.lowercase(Locale.ROOT) }
                for (entry in entries) {
                    currentCoroutineContext().ensureActive()
                    if (shouldPause()) break
                    val file = current[entry.name]
                    val folded = entry.targetName.lowercase(Locale.ROOT)
                    if (folded in occupied || file == null || names.getOrDefault(entry.name.lowercase(Locale.ROOT), 0) != 1 || file != scan.documents[entry.name]) {
                        conflicts++
                    } else if (!file.movable || (entry.targetName != entry.name && !file.renamable)) {
                        failed++
                    } else {
                        val renamed = renamePlanned(layout.sourceId, current, names, file, entry.targetName)
                        if (renamed == null || !move(renamed.id, layout.sourceId, target.id)) {
                            failed++
                        } else {
                            current.remove(renamed.name)
                            decrementName(names, folded)
                            occupied.add(folded)
                            moved++
                        }
                    }
                    done++
                    if (done % 20 == 0 || done == scan.ready.size) onProgress(done, scan.ready.size)
                }
            }
            ShaftOutcome(moved, conflicts, failed, paused = done < scan.ready.size)
        }

    /** Rename in the source only, using the already reviewed plan. No file is deleted. */
    suspend fun renameOnly(scan: ShaftScan, shouldPause: () -> Boolean,
        onProgress: suspend (Int, Int) -> Unit): ShaftOutcome = withContext(Dispatchers.IO) {
        val layout = checkedLayout(scan)
        val current = layout.sourceChildren.associateBy(ShaftDocument::name).toMutableMap()
        val names = layout.sourceChildren.groupingBy { it.name.lowercase(Locale.ROOT) }.eachCount().toMutableMap()
        val entries = scan.ready.filter { it.targetName != it.name }
        var renamed = 0
        var conflicts = 0
        var failed = 0
        var done = 0
        for (entry in entries) {
            currentCoroutineContext().ensureActive()
            if (shouldPause()) break
            val file = current[entry.name]
            if (file == null || names.getOrDefault(entry.name.lowercase(Locale.ROOT), 0) != 1 || file != scan.documents[entry.name] ||
                entry.targetName.lowercase(Locale.ROOT) in names) {
                conflicts++
            } else if (!file.renamable || renamePlanned(layout.sourceId, current, names, file, entry.targetName) == null) {
                failed++
            } else renamed++
            onProgress(++done, entries.size)
        }
        ShaftOutcome(renamed, conflicts, failed, done < entries.size)
    }

    // A provider may return a new document ID after rename. Check the actual display name
    // before moving anything. If the move fails, the named file stays in the selected source for rescan.
    private fun renamePlanned(source: String, current: MutableMap<String, ShaftDocument>,
        names: MutableMap<String, Int>, file: ShaftDocument, targetName: String): ShaftDocument? {
        if (file.name == targetName) return file
        val folded = targetName.lowercase(Locale.ROOT)
        if (!file.renamable || folded in names) return null
        val renamedUri = try {
            DocumentsContract.renameDocument(resolver, document(file.id), targetName)
        } catch (_: IOException) { return null }
          catch (_: IllegalStateException) { return null }
          catch (_: UnsupportedOperationException) { return null }
        if (renamedUri == null) return null
        val actual = query(renamedUri).singleOrNull()
        if (actual == null || actual.directory || actual.name != targetName || actual.size != file.size) {
            // Never continue with a provider-generated suffix or an unverifiable rename.
            runCatching { DocumentsContract.renameDocument(resolver, renamedUri, file.name) }
            current.clear()
            current.putAll(children(source).associateBy(ShaftDocument::name))
            names.clear()
            names.putAll(children(source).groupingBy { it.name.lowercase(Locale.ROOT) }.eachCount())
            return null
        }
        current.remove(file.name)
        current[actual.name] = actual
        decrementName(names, file.name.lowercase(Locale.ROOT))
        names[folded] = 1
        return actual
    }

    private fun decrementName(names: MutableMap<String, Int>, folded: String) {
        val count = names[folded] ?: return
        if (count <= 1) names.remove(folded) else names[folded] = count - 1
    }

    private data class Layout(
        val rootChildren: List<ShaftDocument>,
        val sourceChildren: List<ShaftDocument>,
        val sourceId: String,
        val legacy: Boolean,
        val sourceLabel: String,
        val destinationLabel: String,
    )

    private fun layout(): Layout {
        val rootInfo = query(document(root)).singleOrNull()?.takeIf { it.directory }
            ?: throw IOException("A pasta selecionada não está disponível.")
        val rootChildren = children(root)
        val shaftImages = rootChildren.singleOrNull { it.directory && it.name == "ShaftImages" }
        val legacy = usesLegacyShaftLayout(tree.authority, root, shaftImages != null)
        val source = if (legacy) requireNotNull(shaftImages) else rootInfo
        val sourceLabel = if (legacy) "${rootInfo.name}/ShaftImages" else rootInfo.name
        val destinationLabel = if (legacy) "${rootInfo.name}/Shaft/Illusts" else rootInfo.name
        return Layout(rootChildren, if (legacy) children(source.id) else rootChildren,
            source.id, legacy, sourceLabel, destinationLabel)
    }

    private fun checkedLayout(scan: ShaftScan): Layout {
        require(scan.treeUri == tree.toString()) { "A pasta mudou. Gere uma nova prévia." }
        return layout().also {
            require(it.sourceId == scan.sourceId && it.legacy == scan.legacyLayout) {
                "A estrutura da pasta mudou. Gere uma nova prévia."
            }
        }
    }

    private fun document(id: String): Uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)

    private fun children(id: String): List<ShaftDocument> =
        query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, id))

    private fun query(uri: Uri): List<ShaftDocument> {
        val projection = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
            Document.COLUMN_FLAGS, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED)
        return resolver.query(uri, projection, null, null, null)?.use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    val childId = cursor.getString(0) ?: continue
                    val name = cursor.getString(1) ?: continue
                    val mime = cursor.getString(2) ?: continue
                    add(ShaftDocument(childId, name, mime, cursor.getInt(3),
                        cursor.getLong(4).takeUnless { cursor.isNull(4) },
                        cursor.getLong(5).takeUnless { cursor.isNull(5) }))
                }
            }
        } ?: throw IOException("O Android não conseguiu ler a pasta selecionada.")
    }

    private fun directory(children: List<ShaftDocument>, name: String): ShaftDocument? {
        val matches = children.filter { it.name.equals(name, ignoreCase = true) }
        if (matches.isEmpty()) return null
        val item = matches.singleOrNull() ?: throw IOException("O destino $name é ambíguo.")
        if (!item.directory || item.name != name) throw IOException("O destino $name está ocupado.")
        return item
    }

    private fun createDirectory(parent: String, name: String): ShaftDocument {
        val uri = DocumentsContract.createDocument(resolver, document(parent), Document.MIME_TYPE_DIR, name)
            ?: throw IOException("O Android não conseguiu criar a pasta.")
        return query(uri).singleOrNull()?.takeIf { it.name == name && it.directory }
            ?: throw IOException("O Android criou uma pasta com nome diferente do destino.")
    }

    private fun move(file: String, source: String, destination: String): Boolean {
        return try {
            DocumentsContract.moveDocument(resolver, document(file), document(source), document(destination)) != null
        } catch (_: IOException) {
            false
        } catch (_: IllegalStateException) {
            false
        } catch (_: UnsupportedOperationException) {
            false
        }
    }
}
