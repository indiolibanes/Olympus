package org.rhea.workspace

import java.util.Locale

internal data class LocalArtwork(val id: String, val folder: String, val name: String, val size: Long)
internal data class DriveDuplicate(val local: LocalArtwork, val remote: DriveItem, val folderId: String)
internal data class RemoteImage(val folderId: String, val item: DriveItem)

internal data class SyncPlan(
    val account: String,
    val upload: List<LocalArtwork>,
    val duplicates: List<DriveDuplicate>,
    /** Same name as a Drive file with different content. */
    val conflicts: List<LocalArtwork>,
    /** Identical to another local file that is already going to be sent. */
    val repeated: List<LocalArtwork>,
)

internal fun isAnimation(name: String) = name.endsWith(".gif", ignoreCase = true)

/** Animations live in Shaft/Ugoira and everything else in Shaft/Illusts, each by artist ID. */
internal fun syncKey(file: LocalArtwork): Pair<Boolean, String?> = isAnimation(file.name) to artistId(file.folder)

/** A file is a duplicate only when size and content both match. Hashes are read only when sizes match. */
internal fun planDriveSync(account: String, local: List<LocalArtwork>,
    remote: Map<Pair<Boolean, String?>, List<RemoteImage>>, hash: (LocalArtwork) -> String?): SyncPlan {
    val hashes = mutableMapOf<String, String?>()
    fun hashOf(file: LocalArtwork) = hashes.getOrPut(file.id) { hash(file) }
    val upload = mutableListOf<LocalArtwork>()
    val duplicates = mutableListOf<DriveDuplicate>()
    val conflicts = mutableListOf<LocalArtwork>()
    val repeated = mutableListOf<LocalArtwork>()
    val queuedBySize = mutableMapOf<Long, MutableList<LocalArtwork>>()
    val queuedNames = mutableSetOf<Pair<Pair<Boolean, String?>, String>>()
    for (file in local.sortedWith(compareBy(LocalArtwork::folder, LocalArtwork::name))) {
        val existing = remote[syncKey(file)].orEmpty()
        val same = existing.firstOrNull {
            it.item.size == file.size && it.item.md5 != null && it.item.md5 == hashOf(file)
        }
        if (same != null) {
            duplicates.add(DriveDuplicate(file, same.item, same.folderId))
            continue
        }
        val name = syncKey(file) to file.name.lowercase(Locale.ROOT)
        val twin = queuedBySize[file.size]?.any { hashOf(it) != null && hashOf(it) == hashOf(file) } == true
        when {
            twin -> repeated.add(file)
            existing.any { it.item.name.equals(file.name, ignoreCase = true) } || !queuedNames.add(name) ->
                conflicts.add(file)
            else -> {
                upload.add(file)
                queuedBySize.getOrPut(file.size) { mutableListOf() }.add(file)
            }
        }
    }
    return SyncPlan(account, upload, duplicates, conflicts, repeated)
}
