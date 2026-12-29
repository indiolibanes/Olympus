package org.rhea.workspace

import kotlin.math.abs
import kotlin.math.max

internal data class CloudImage(val item: DriveItem, val folderId: String, val folderName: String)

/** A Danbooru file that repeats a Pixiv one. [identical] means the same bytes. */
internal data class CrossMatch(val pixiv: CloudImage, val booru: CloudImage, val identical: Boolean,
    /** Who Pixiv says made it, looked up only for a Shaft file that is outside any artist folder. */
    val owner: PixivArtist? = null, val post: Long = 0,
    /** Pixiv could not be asked yet, so this pair is not offered ready marked. */
    val pending: Boolean = false) {
    val action get() = when {
        artistId(pixiv.folderName) != null -> CrossAction.KEEP_PIXIV
        owner != null -> CrossAction.MOVE_TO_ARTIST
        pixivPage.containsMatchIn(pixiv.item.name) -> CrossAction.KEEP_PIXIV
        else -> CrossAction.KEEP_BOORU
    }
    val keeper get() = if (action == CrossAction.KEEP_BOORU) booru else pixiv
    val leaving get() = if (action == CrossAction.KEEP_BOORU) pixiv else booru
}

/** A file that still carries Pixiv's own work and page number is a Pixiv file wherever it sits. */
private val pixivPage = Regex("(?:^|[ _])[1-9][0-9]*_p[0-9]+\\.[A-Za-z0-9]+$")

/** A Shaft folder that names no artist (such as a loose "Danbooru") does not make its files the sorted copy. */
internal enum class CrossAction { KEEP_PIXIV, MOVE_TO_ARTIST, KEEP_BOORU }

/** Pixiv files with the same pixel size as a Danbooru one, still to be looked at. */
internal data class CrossCandidate(val booru: CloudImage, val others: List<CloudImage>)

internal data class CrossPlan(val account: String, val rootId: String, val pixiv: Int, val booru: Int,
    val matches: List<CrossMatch>, val candidates: List<CrossCandidate>, val looked: Boolean)

/** The formats the workspace can preview and clean up. */
internal val crossTypes = setOf("image/jpeg", "image/png", "image/webp", "image/gif", "image/avif")

internal const val COMPARED_SIDE = 96

/** Pixiv (Shaft) is the collection that stays, so only Danbooru files are ever offered for removal. */
internal fun planCross(pixiv: List<CloudImage>, booru: List<CloudImage>): Pair<List<CrossMatch>, List<CrossCandidate>> {
    // Files already in an artist folder are preferred over loose ones when both repeat the same drawing.
    val usable = pixiv.filter { it.item.version != null }
        .sortedWith(compareBy<CloudImage> { artistId(it.folderName) == null }.thenBy { it.item.name })
    val exact = usable.filter { it.item.md5 != null }.groupBy { it.item.size to it.item.md5 }
    // Animations are left to the exact match: a preview only shows their first frame.
    val still = usable.filter { it.item.mime != "image/gif" && it.item.width != null && it.item.height != null }
        .groupBy { it.item.width to it.item.height }
    val matches = mutableListOf<CrossMatch>()
    val candidates = mutableListOf<CrossCandidate>()
    for (copy in booru.filter { it.item.version != null }.sortedBy { it.item.name }) {
        val item = copy.item
        val same = item.md5?.let { exact[item.size to it]?.firstOrNull() }
        if (same != null) {
            matches.add(CrossMatch(same, copy, identical = true))
        } else if (item.mime != "image/gif" && item.width != null && item.height != null) {
            still[item.width to item.height]?.let { candidates.add(CrossCandidate(copy, it)) }
        }
    }
    return matches to candidates
}

/**
 * Both pictures already scaled to the same square. Re-encoding moves every pixel a little; a variant
 * drawing moves a few pixels a lot, so the largest difference matters as much as the average.
 */
internal fun samePicture(first: IntArray, second: IntArray): Boolean {
    if (first.size != second.size || first.isEmpty()) return false
    var total = 0L
    var worst = 0
    for (index in first.indices) {
        for (shift in intArrayOf(0, 8, 16)) {
            val difference = abs((first[index] shr shift and 0xFF) - (second[index] shr shift and 0xFF))
            total += difference
            worst = max(worst, difference)
        }
    }
    return worst <= 32 && total <= 4L * 3 * first.size
}
