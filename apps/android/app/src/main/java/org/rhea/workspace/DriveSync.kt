package org.rhea.workspace

import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

internal data class LocalArtwork(val id: String, val folder: String, val name: String, val size: Long,
    val modified: Long = 0)
internal data class DriveDuplicate(val local: LocalArtwork, val remote: DriveItem, val folderId: String)
internal data class RemoteImage(val folderId: String, val item: DriveItem, val folderName: String = "")

/** Every image below the Illusts folder, however deep. Both lists cover the whole Drive. */
internal fun illustsImages(folders: List<DriveItem>, images: List<DriveItem>): List<RemoteImage> {
    val named = folders.filter { it.name.trim().equals("Illusts", ignoreCase = true) }
    // Illusts/Shaft/Illusts has the same name, so the collection is the one that holds Shaft.
    val holders = folders.filter { it.name.trim().equals("Shaft", ignoreCase = true) }.mapNotNull { it.parent }.toSet()
    val candidates = named.filter { it.id in holders }.ifEmpty { named }
    if (candidates.isEmpty()) throw IOException("Não achei a pasta Illusts no Drive desta conta.")
    val root = candidates.singleOrNull() ?: throw IOException("Há mais de uma pasta Illusts no Drive.")
    val children = folders.groupBy { it.parent }
    val names = mutableMapOf(root.id to root.name)
    val pending = ArrayDeque(listOf(root.id))
    while (pending.isNotEmpty()) {
        for (child in children[pending.removeFirst()].orEmpty()) {
            if (names.put(child.id, child.name) == null) pending.add(child.id)
        }
    }
    return images.mapNotNull { item ->
        val parent = item.parent ?: return@mapNotNull null
        names[parent]?.let { RemoteImage(parent, item, it) }
    }
}

internal data class SyncPlan(
    val account: String,
    val upload: List<LocalArtwork>,
    val duplicates: List<DriveDuplicate>,
    /** Same name as a Drive file with different content. */
    val conflicts: List<LocalArtwork>,
    /** Identical to another local file that is already going to be sent. */
    val repeated: List<LocalArtwork>,
    /** Not on Drive, but outside an artist folder, so there is no destination for them yet. */
    val unsorted: List<LocalArtwork> = emptyList(),
)

internal fun isAnimation(name: String) = name.endsWith(".gif", ignoreCase = true)

/** Animations live in Shaft/Ugoira and everything else in Shaft/Illusts, each by artist ID. */
internal fun syncKey(file: LocalArtwork): Pair<Boolean, String?> = isAnimation(file.name) to artistId(file.folder)

/** Only files that share a size with a Drive file or with another local file ever need to be read. */
internal fun needingHash(local: List<LocalArtwork>, remote: List<RemoteImage>): List<LocalArtwork> {
    val remoteSizes = remote.mapNotNullTo(mutableSetOf()) { it.item.size }
    val localSizes = local.groupingBy { it.size }.eachCount()
    return local.filter { it.size in remoteSizes || localSizes.getValue(it.size) > 1 }
}

/** Checksums already read on this phone; a file whose size or date changed is read again. */
internal class HashCache(private val file: File) {
    private val known = ConcurrentHashMap<String, String>()

    init {
        if (file.isFile) file.forEachLine { line ->
            val split = line.lastIndexOf('\t')
            if (split > 0) known[line.substring(0, split)] = line.substring(split + 1)
        }
    }

    private fun key(artwork: LocalArtwork) = "${artwork.id}\t${artwork.size}\t${artwork.modified}"

    fun hash(artwork: LocalArtwork, read: () -> String?): String? {
        // Without a modification date a changed file could not be told apart.
        if (artwork.modified <= 0) return read()
        return known[key(artwork)] ?: read()?.also { known[key(artwork)] = it }
    }

    fun save() {
        val temporary = File(file.path + ".tmp")
        temporary.printWriter().use { out -> known.forEach { (key, hash) -> out.println("$key\t$hash") } }
        if (!temporary.renameTo(file)) temporary.delete()
    }
}

/** A file is a duplicate only when size and content both match. Hashes are read only when sizes match. */
internal fun planDriveSync(account: String, local: List<LocalArtwork>,
    remote: List<RemoteImage>, hash: (LocalArtwork) -> String?): SyncPlan {
    val hashes = mutableMapOf<String, String?>()
    fun hashOf(file: LocalArtwork) = hashes.getOrPut(file.id) { hash(file) }
    val upload = mutableListOf<LocalArtwork>()
    val duplicates = mutableListOf<DriveDuplicate>()
    val conflicts = mutableListOf<LocalArtwork>()
    val repeated = mutableListOf<LocalArtwork>()
    val unsorted = mutableListOf<LocalArtwork>()
    // A copy counts wherever it is under Illusts; a taken name only matters in the same artist folder.
    val bySize = remote.groupBy { it.item.size }
    val taken = remote.mapTo(mutableSetOf()) {
        (isAnimation(it.item.name) to artistId(it.folderName)) to it.item.name.lowercase(Locale.ROOT)
    }
    val queuedBySize = mutableMapOf<Long, MutableList<LocalArtwork>>()
    val queuedNames = mutableSetOf<Pair<Pair<Boolean, String?>, String>>()
    for (file in local.sortedWith(compareBy(LocalArtwork::folder, LocalArtwork::name))) {
        val same = bySize[file.size].orEmpty().firstOrNull { it.item.md5 != null && it.item.md5 == hashOf(file) }
        if (same != null) {
            duplicates.add(DriveDuplicate(file, same.item, same.folderId))
            continue
        }
        val name = syncKey(file) to file.name.lowercase(Locale.ROOT)
        val twin = queuedBySize[file.size]?.any { hashOf(it) != null && hashOf(it) == hashOf(file) } == true
        when {
            twin -> repeated.add(file)
            artistId(file.folder) == null -> unsorted.add(file)
            name in taken || !queuedNames.add(name) -> conflicts.add(file)
            else -> {
                upload.add(file)
                queuedBySize.getOrPut(file.size) { mutableListOf() }.add(file)
            }
        }
    }
    return SyncPlan(account, upload, duplicates, conflicts, repeated, unsorted)
}
