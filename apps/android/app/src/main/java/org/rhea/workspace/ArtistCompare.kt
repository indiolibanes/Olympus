package org.rhea.workspace

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.net.URLEncoder
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal enum class ArtistPlatform(val label: String) { PIXIV("Pixiv"), DANBOORU("Danbooru") }

/** [key] is the Pixiv user id, or empty for Danbooru, where [address] alone identifies the artist. */
internal data class ArtistQuery(val platform: ArtistPlatform, val key: String, val address: String)

private val pixivProfile = Regex(
    "https://(?:www\\.)?pixiv\\.net/(?:[a-z]{2}(?:-[a-z]{2})?/)?(?:users/|member\\.php\\?id=)([1-9][0-9]{0,19})(?:[/?&#].*)?",
    RegexOption.IGNORE_CASE)
private val booruProfile = Regex("https://danbooru\\.donmai\\.us/(?:artists/[0-9]+|posts\\?(?:.*&)?tags=).*",
    RegexOption.IGNORE_CASE)

private fun pixivQuery(id: String) = ArtistQuery(ArtistPlatform.PIXIV, id, "https://www.pixiv.net/users/$id")

/** A profile link, a Pixiv id, a Shaft folder name such as "Name (123)", or a Danbooru artist tag. */
internal fun artistQuery(input: String): ArtistQuery? {
    val value = input.trim()
    if (value.isEmpty() || value.length > 2000) return null
    pixivProfile.matchEntire(value)?.let { return pixivQuery(it.groupValues[1]) }
    if (booruProfile.matches(value)) return ArtistQuery(ArtistPlatform.DANBOORU, "", value)
    if (value.contains("://") || value.contains('/')) return null
    if (shaftPixivId.matches(value)) return pixivQuery(value)
    artistId(value)?.let { return pixivQuery(it) }
    val tag = value.replace(Regex("\\s+"), "_").lowercase(Locale.ROOT)
    if (tag.length > 100 || tag.contains(':')) return null
    return ArtistQuery(ArtistPlatform.DANBOORU, "",
        "https://danbooru.donmai.us/posts?tags=" + URLEncoder.encode(tag, "UTF-8"))
}

/** What the source has against what is already kept. [newer] is what came after the newest one owned. */
internal data class ArtistGap(val total: Int, val onDrive: Int, val onPhone: Int, val missing: List<String>,
    val newer: List<String>)

/** [works] newest first. A work counts as owned when any of its pages is kept. */
internal fun pixivGap(works: List<String>, drive: Collection<String>, phone: Collection<String>): ArtistGap {
    val inDrive = drive.mapNotNullTo(mutableSetOf(), ::artworkId)
    val inPhone = phone.mapNotNullTo(mutableSetOf(), ::artworkId)
    val missing = works.filter { it !in inDrive && it !in inPhone }
    val latest = works.filter { it in inDrive || it in inPhone }.mapNotNull(String::toBigIntegerOrNull).maxOrNull()
    val newer = if (latest == null) missing
        else missing.filter { id -> id.toBigIntegerOrNull()?.let { it > latest } == true }
    return ArtistGap(works.size, works.count { it in inDrive }, works.count { it in inPhone }, missing, newer)
}

private val booruNumber = Regex("danbooru[-_ ]([1-9][0-9]{0,11})", RegexOption.IGNORE_CASE)
private val checksum = Regex("(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])", RegexOption.IGNORE_CASE)

/** Danbooru files are recognised by the post number or the MD5, whether in the name or in the bytes. */
internal class BooruOwned(names: Collection<String>, hashes: Collection<String>) {
    private val posts = names.mapNotNullTo(mutableSetOf()) { booruNumber.find(it)?.groupValues?.get(1)?.toLongOrNull() }
    private val sums = (hashes + names.mapNotNull { checksum.find(it)?.value })
        .mapTo(mutableSetOf()) { it.lowercase(Locale.ROOT) }

    fun has(postId: Long, md5: String) = postId in posts || (md5.isNotEmpty() && md5.lowercase(Locale.ROOT) in sums)
}

internal data class PhoneFile(val tree: Uri, val id: String, val name: String, val size: Long)

/** Every image in the folders this app may read, a few levels deep. Unreadable folders are counted. */
internal suspend fun phoneImages(context: Context, trees: List<Uri>): Pair<List<PhoneFile>, Int> =
    withContext(Dispatchers.IO) {
        val found = mutableListOf<PhoneFile>()
        val seen = mutableSetOf<String>()
        var unreadable = 0
        for (tree in trees) {
            var folders = listOf(DocumentsContract.getTreeDocumentId(tree))
            var depth = 0
            while (folders.isNotEmpty() && depth++ < 5 && found.size < 40_000) {
                val next = mutableListOf<String>()
                for (folder in folders) {
                    currentCoroutineContext().ensureActive()
                    if (!seen.add(tree.authority + "/" + folder)) continue
                    val read = runCatching {
                        context.contentResolver.query(
                            DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder),
                            arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
                                Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE), null, null, null)?.use {
                            while (it.moveToNext()) {
                                val id = it.getString(0) ?: continue
                                val name = it.getString(1) ?: continue
                                if (it.getString(2) == Document.MIME_TYPE_DIR) {
                                    if (!name.startsWith(".")) next += id
                                } else if (isShaftImage(name)) {
                                    found += PhoneFile(tree, id, name, if (it.isNull(3)) 0 else it.getLong(3))
                                }
                            }
                            true
                        }
                    }.getOrNull()
                    if (read == null) unreadable++
                }
                folders = next
            }
        }
        found to unreadable
    }

/** MD5 of the phone files that could be one of the posts: only sizes the source reports are read. */
internal suspend fun phoneHashes(context: Context, files: List<PhoneFile>, sizes: Set<Long>): List<String> =
    withContext(Dispatchers.IO) {
        files.filter { it.size in sizes }.mapNotNull { file ->
            currentCoroutineContext().ensureActive()
            runCatching {
                context.contentResolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(file.tree, file.id))
                    ?.use(::contentHash)
            }.getOrNull()
        }
    }

/** An artist already kept in a Shaft folder, offered for comparison without typing. */
internal data class KnownArtist(val id: String, val name: String, val onDrive: Boolean, val onPhone: Boolean)

/**
 * [drive] pairs a Shaft folder name with the Pixiv id the workspace recorded for it, if any;
 * [phone] is folder names. The id in "Name (123)" identifies the artist when nothing was recorded.
 */
internal fun knownArtists(drive: List<Pair<String, String?>>, phone: List<String>): List<KnownArtist> {
    val found = linkedMapOf<String, KnownArtist>()
    fun add(folder: String, recorded: String?, onDrive: Boolean) {
        val suffix = artistId(folder)
        val id = recorded?.takeIf { shaftPixivId.matches(it) } ?: suffix ?: return
        val name = (if (suffix != null) folder.substringBeforeLast(" (") else folder).trim()
        val before = found[id]
        found[id] = KnownArtist(id, before?.name ?: name.ifEmpty { id },
            onDrive || before?.onDrive == true, !onDrive || before?.onPhone == true)
    }
    drive.forEach { (folder, recorded) -> add(folder, recorded, true) }
    phone.forEach { add(it, null, false) }
    return found.values.sortedBy { it.name.lowercase(Locale.ROOT) }
}

/** Artist folders ("Name (123)") inside the folders this app may read. Files are not opened. */
internal suspend fun phoneArtistFolders(context: Context, trees: List<Uri>): List<String> =
    withContext(Dispatchers.IO) {
        val found = linkedSetOf<String>()
        val seen = mutableSetOf<String>()
        for (tree in trees) {
            var folders = listOf(DocumentsContract.getTreeDocumentId(tree))
            var depth = 0
            while (folders.isNotEmpty() && depth++ < 4 && seen.size < 20_000) {
                val next = mutableListOf<String>()
                for (folder in folders) {
                    currentCoroutineContext().ensureActive()
                    if (!seen.add(tree.authority + "/" + folder)) continue
                    runCatching {
                        context.contentResolver.query(
                            DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder),
                            arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME,
                                Document.COLUMN_MIME_TYPE), null, null, null)?.use {
                            while (it.moveToNext()) {
                                val id = it.getString(0) ?: continue
                                val name = it.getString(1) ?: continue
                                if (it.getString(2) != Document.MIME_TYPE_DIR || name.startsWith(".")) continue
                                if (artistId(name) != null) found += name else next += id
                            }
                        }
                    }
                }
                folders = next
            }
        }
        found.toList()
    }
