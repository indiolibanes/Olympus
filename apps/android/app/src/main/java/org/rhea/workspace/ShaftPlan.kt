package org.rhea.workspace

import java.util.Locale

internal val shaftPixivId = Regex("[1-9][0-9]{0,19}")
// Manual Pixiv saves encode download time after the artwork id, not a second artwork id.
private val manualName = Regex("illust_([1-9][0-9]{0,19})(?:_p([0-9]{1,5}))?_[0-9]{8}_[0-9]{6}", RegexOption.IGNORE_CASE)
private val artworkSuffix = Regex("(?:^|[ _])([1-9][0-9]{0,19})(?:[ _]p[0-9]+)?$", RegexOption.IGNORE_CASE)
private val cameraName = Regex(
    "(?:IMG|DSC|DSCF|PXL|MVIMG|SCREEN[ _-]?SHOT)[ _-][0-9]+(?:[ _.-][0-9]+)*",
    RegexOption.IGNORE_CASE,
)
private val artistSuffix = Regex(".+ \\(([1-9][0-9]{0,19})\\)")
private val extensions = setOf("jpg", "jpeg", "png", "webp", "gif", "avif", "jxl")

internal fun isShaftImage(name: String): Boolean = name.substringAfterLast('.', "").lowercase(Locale.ROOT) in extensions
internal data class ManualPixivName(val work: String, val page: Int?)
internal fun manualPixivName(name: String): ManualPixivName? {
    if (!isShaftImage(name)) return null
    val match = manualName.matchEntire(name.substringBeforeLast('.')) ?: return null
    return ManualPixivName(match.groupValues[1], match.groupValues[2].toIntOrNull())
}

internal fun artworkId(name: String): String? {
    val stem = name.substringBeforeLast('.')
    if (!isShaftImage(name) || cameraName.matches(stem)) return null
    if (stem.startsWith("illust_", ignoreCase = true)) return manualPixivName(name)?.work
    return artworkSuffix.find(stem)?.groupValues?.get(1)
}

internal fun artistId(folder: String): String? = artistSuffix.matchEntire(folder)?.groupValues?.get(1)

internal data class PixivArtist(
    val id: String,
    val name: String,
    val title: String? = null,
    val pageCount: Int? = null,
) {
    val hasWorkMetadata get() = !title.isNullOrBlank() && pageCount != null && pageCount in 1..10_000
    fun folder(): String {
        val safe = cleanDocumentName(name.replace(Regex("[<>:\"|?*]"), "_").trim(' ', '.'))
        // One component must fit even when every character takes multiple UTF-8 bytes.
        val shortened = safe.take(70).trimEnd { Character.isHighSurrogate(it) }.trimEnd(' ', '.')
        return "${shortened.ifBlank { "Pixiv" }} ($id)"
    }
}

/** Only verified metadata and an unambiguous page can yield a new local name. */
internal fun normalizedShaftName(name: String, metadata: PixivArtist, knownPage: Int? = null): String? {
    val manual = manualPixivName(name) ?: return null
    if (!metadata.hasWorkMetadata) return null
    val pages = requireNotNull(metadata.pageCount)
    val page = manual.page ?: if (pages == 1) 0 else knownPage ?: return null
    if (page !in 0 until pages) return null
    val raw = requireNotNull(metadata.title).replace(Regex("[<>:\"|?*]"), "_").trim(' ', '.')
    if (raw.isBlank()) return null
    val safe = cleanDocumentName(raw).trim(' ', '.')
    val suffix = " ${manual.work} p$page.${name.substringAfterLast('.')}"
    // Limit UTF-8 bytes, not just UTF-16 characters; do not cut a surrogate pair.
    var shortened = safe
    while ((shortened + suffix).toByteArray(Charsets.UTF_8).size > 230 && shortened.isNotEmpty()) {
        shortened = shortened.dropLast(1).trimEnd { Character.isHighSurrogate(it) }
    }
    shortened = shortened.trimEnd(' ', '.')
    if (shortened.isBlank()) return null
    return shortened + suffix
}

internal enum class ShaftDisposition { READY, NO_ID, UNAVAILABLE, PENDING, AMBIGUOUS, COLLISION, PAGE_UNCERTAIN, DUPLICATE }

internal data class ShaftEntry(
    val name: String,
    val folder: String?,
    val disposition: ShaftDisposition,
    val targetName: String = name,
    val pageUnknown: Boolean = false,
)

internal data class ShaftIndex(
    val folders: Map<String, List<String>>,
    val titles: Map<String, Set<String>>,
    val localArtists: Map<String, Set<String>>,
)

internal fun planShaftFiles(
    names: List<String>,
    index: ShaftIndex,
    remote: Map<String, PixivArtist>,
    unavailable: Set<String>,
    normalizeManual: Boolean = false,
    pages: Map<String, Int> = emptyMap(),
    duplicates: Set<String> = emptySet(),
    keepUncertainName: Boolean = false,
): List<ShaftEntry> {
    val newFolders = remote.values.distinctBy(PixivArtist::id).associate { it.id to it.folder() }
    val sourceNames = names.map { it.lowercase(Locale.ROOT) }.toSet()
    val rows = names.filter(::isShaftImage).map { name ->
        if (name in duplicates) return@map ShaftEntry(name, null, ShaftDisposition.DUPLICATE)
        val work = artworkId(name)
        if (work == null) return@map ShaftEntry(name, null, ShaftDisposition.NO_ID)
        val metadata = remote[work]
        val local = index.localArtists[work]
        if (local != null && metadata != null && metadata.id !in local) return@map ShaftEntry(name, null, ShaftDisposition.AMBIGUOUS)
        val owners = local ?: setOfNotNull(metadata?.id)
        if (owners.size > 1) return@map ShaftEntry(name, null, ShaftDisposition.AMBIGUOUS)
        val owner = owners.singleOrNull()
        if (owner == null) {
            val reason = if (work in unavailable) ShaftDisposition.UNAVAILABLE else ShaftDisposition.PENDING
            return@map ShaftEntry(name, null, reason)
        }
        val folders = index.folders[owner] ?: listOf(newFolders.getValue(owner))
        val folder = folders.singleOrNull() ?: return@map ShaftEntry(name, null, ShaftDisposition.AMBIGUOUS)
        val manual = if (normalizeManual) manualPixivName(name) else null
        var pageUnknown = false
        val target = if (manual != null) {
            if (work in unavailable) return@map ShaftEntry(name, folder, ShaftDisposition.UNAVAILABLE)
            if (metadata == null || !metadata.hasWorkMetadata) return@map ShaftEntry(name, folder, ShaftDisposition.PENDING)
            normalizedShaftName(name, metadata, pages[name]) ?: run {
                if (!keepUncertainName) return@map ShaftEntry(name, folder, ShaftDisposition.PAGE_UNCERTAIN)
                pageUnknown = true
                name
            }
        } else name
        val folded = target.lowercase(Locale.ROOT)
        val occupied = folded in index.titles[folder].orEmpty() ||
            (target != name && folded in sourceNames)
        ShaftEntry(name, folder, if (occupied) ShaftDisposition.COLLISION else ShaftDisposition.READY, target, pageUnknown)
    }
    val counts = rows.filter { it.disposition == ShaftDisposition.READY }
        .groupingBy { it.folder to it.targetName.lowercase(Locale.ROOT) }.eachCount()
    return rows.map { row ->
        if (counts.getOrDefault(row.folder to row.targetName.lowercase(Locale.ROOT), 0) > 1) {
            row.copy(disposition = ShaftDisposition.COLLISION)
        } else row
    }
}
