package org.rhea.workspace

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.IOException
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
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

internal data class ShaftScan(
    val documents: Map<String, ShaftDocument>,
    val entries: List<ShaftEntry>,
    val pause: String?,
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
        require(tree.authority == "com.android.externalstorage.documents" && DocumentsContract.isTreeUri(tree)) {
            "Escolha Pictures no armazenamento do celular."
        }
        root = DocumentsContract.getTreeDocumentId(tree)
        require(root.substringAfter(':') == "Pictures") { "Selecione a pasta Pictures inteira." }
    }

    suspend fun scan(shouldPause: () -> Boolean, onProgress: suspend (Int, Int) -> Unit): ShaftScan = withContext(Dispatchers.IO) {
        val pictures = children(root)
        val source = requireNotNull(directory(pictures, "ShaftImages")) { "A pasta Pictures/ShaftImages está ausente." }
        val files = children(source.id).filter { !it.directory && isShaftImage(it.name) }
        val wanted = files.mapNotNull { artworkId(it.name) }.toSet()
        val destination = directory(pictures, "Shaft")?.let { directory(children(it.id), "Illusts") }
        val folders = mutableMapOf<String, MutableList<String>>()
        val titles = mutableMapOf<String, Set<String>>()
        val authors = mutableMapOf<String, MutableSet<String>>()
        for (folder in destination?.let { children(it.id) }.orEmpty()) {
            currentCoroutineContext().ensureActive()
            val owner = artistId(folder.name) ?: continue
            // A file with the advertised folder's name also occupies this destination.
            folders.getOrPut(owner) { mutableListOf() }.add(folder.name)
            if (!folder.directory) {
                titles[folder.name] = files.map { it.name.lowercase(Locale.ROOT) }.toSet()
                continue
            }
            val contents = children(folder.id)
            titles[folder.name] = contents.map { it.name.lowercase(Locale.ROOT) }.toSet()
            for (item in contents) {
                val work = if (item.directory) null else artworkId(item.name)
                if (work != null && work in wanted) authors.getOrPut(work) { mutableSetOf() }.add(owner)
            }
        }
        val metadataWanted = files.mapNotNull { manualPixivName(it.name)?.work }.toSet()
        val lookup = resolveShaftAuthors(context, (wanted - authors.keys) + metadataWanted, shouldPause, metadataWanted, onProgress)
        val index = ShaftIndex(folders, titles, authors)
        ShaftScan(files.associateBy(ShaftDocument::name),
            planShaftFiles(files.map(ShaftDocument::name).sorted(), index, lookup.authors, lookup.unavailable, normalizeManual = true), lookup.pause)
    }

    suspend fun apply(
        scan: ShaftScan,
        shouldPause: () -> Boolean,
        onProgress: suspend (Int, Int) -> Unit,
    ): ShaftOutcome =
        withContext(Dispatchers.IO) {
            val pictures = children(root)
            val source = requireNotNull(directory(pictures, "ShaftImages")) { "A pasta ShaftImages está ausente." }
            val current = children(source.id).associateBy(ShaftDocument::name).toMutableMap()
            val names = current.keys.groupingBy { it.lowercase(Locale.ROOT) }.eachCount().toMutableMap()
            val shaft = directory(pictures, "Shaft") ?: createDirectory(root, "Shaft")
            val destination = directory(children(shaft.id), "Illusts") ?: createDirectory(shaft.id, "Illusts")
            val existing = children(destination.id)
            val byName = existing.associateBy(ShaftDocument::name)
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
                    directory(byName[name]?.let(::listOf).orEmpty(), name) ?: createDirectory(destination.id, name)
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
                    if (folded in occupied || file == null || file != scan.documents[entry.name]) {
                        conflicts++
                    } else if (!file.movable || (entry.targetName != entry.name && !file.renamable)) {
                        failed++
                    } else {
                        val renamed = renamePlanned(source.id, current, names, file, entry.targetName)
                        if (renamed == null || !move(renamed.id, source.id, target.id)) {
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
        val source = requireNotNull(directory(children(root), "ShaftImages")) { "A pasta ShaftImages está ausente." }
        val current = children(source.id).associateBy(ShaftDocument::name).toMutableMap()
        val names = current.keys.groupingBy { it.lowercase(Locale.ROOT) }.eachCount().toMutableMap()
        val entries = scan.ready.filter { it.targetName != it.name }
        var renamed = 0
        var conflicts = 0
        var failed = 0
        var done = 0
        for (entry in entries) {
            currentCoroutineContext().ensureActive()
            if (shouldPause()) break
            val file = current[entry.name]
            if (file == null || file != scan.documents[entry.name] ||
                entry.targetName.lowercase(Locale.ROOT) in names) {
                conflicts++
            } else if (!file.renamable || renamePlanned(source.id, current, names, file, entry.targetName) == null) {
                failed++
            } else renamed++
            onProgress(++done, entries.size)
        }
        ShaftOutcome(renamed, conflicts, failed, done < entries.size)
    }

    // A provider may return a new document ID after rename. Check the actual display name
    // before moving anything. If the move fails, the named file stays in ShaftImages for rescan.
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
            names.putAll(current.keys.groupingBy { it.lowercase(Locale.ROOT) }.eachCount())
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
        val item = children.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: return null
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
