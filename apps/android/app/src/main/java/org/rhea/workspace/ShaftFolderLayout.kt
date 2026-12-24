package org.rhea.workspace

/** Preserve the original Pictures/ShaftImages migration only when that exact layout is present.
 * Every other granted tree is the source itself, with artist subfolders created inside it. */
internal fun usesLegacyShaftLayout(authority: String?, documentId: String, hasShaftImages: Boolean): Boolean =
    authority == "com.android.externalstorage.documents" &&
        documentId.substringAfter(':') == "Pictures" && hasShaftImages

/** Folder names Shaft and this app put between a chosen folder and the artist folders. */
private val shaftContainers = setOf("shaft", "shaftimages", "illusts", "ugoira")

/** Every "Name (ID)" folder at the chosen level or inside those containers, at most two deep. */
internal fun <T> artistFolders(top: List<T>, name: (T) -> String, isFolder: (T) -> Boolean,
    children: (T) -> List<T>, depth: Int = 2): List<T> = top.filter(isFolder).flatMap { folder ->
    when {
        artistId(name(folder)) != null -> listOf(folder)
        depth > 0 && name(folder).trim().lowercase(java.util.Locale.ROOT) in shaftContainers ->
            artistFolders(children(folder), name, isFolder, children, depth - 1)
        else -> emptyList()
    }
}
