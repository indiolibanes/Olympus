package org.rhea.workspace

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

internal data class IrisMetadataCatalog(val account: String, val root: String, val branches: Map<String, DriveItem>)
internal data class IrisMetadataTarget(val file: DriveItem, val folder: DriveItem, val path: String)
internal enum class IrisMetadataStatus { READY, CURRENT, PENDING, UPDATED }
internal data class IrisMetadataRow(
    val target: IrisMetadataTarget,
    val status: IrisMetadataStatus,
    val name: String = "",
    val reason: String = "",
    val source: String = "",
    val details: String = "",
    val token: String = "",
    /** The Pixiv artist whose folder this loose file should move into. */
    val owner: PixivArtist? = null,
    /** False when the name and description are already right and only the folder is wrong. */
    val change: Boolean = true,
)

private val genericNames = listOf(
    Regex("[0-9a-f]{32}"), Regex("__.*__[0-9a-f]{32}"), Regex("sample-[0-9a-f]{32}"),
    Regex("illust_[0-9].*"), Regex("[0-9]+(_(p|ugoira)[0-9]*)?([ _-]*\\([0-9]+\\))?"), Regex("[0-9_ -]+"),
    Regex("(img|image|download|screenshot)([ _-]*[0-9][0-9 _-]*)?( *\\([0-9]+\\))?"),
    Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"),
)

/** A name that says nothing about the drawing: a checksum, a bare number or what a download left behind. */
internal fun isGenericName(name: String): Boolean {
    val stem = name.substringBeforeLast('.').trim().lowercase(java.util.Locale.ROOT)
    return genericNames.any { it.matches(stem) }
}

internal interface IrisMetadataGateway {
    suspend fun preview(target: IrisMetadataTarget): IrisMetadataRow
    suspend fun apply(row: IrisMetadataRow)
}

internal class IrisMetadataReview(private val targets: List<IrisMetadataTarget>, private val gateway: IrisMetadataGateway) {
    private var cursor = 0
    private val results = mutableListOf<IrisMetadataRow>()
    val rows: List<IrisMetadataRow> get() = results
    val complete get() = cursor == targets.size
    val selected = linkedSetOf<String>()

    suspend fun examine(pace: suspend () -> Unit, progress: (Int, Int) -> Unit): String? {
        while (!complete) {
            currentCoroutineContext().ensureActive()
            val target = targets[cursor]
            progress(cursor + 1, targets.size)
            val row = if (target.file.version == null) {
                IrisMetadataRow(target, IrisMetadataStatus.PENDING, reason = "O Drive não retornou a revisão deste arquivo.")
            } else {
                try {
                    pace()
                    gateway.preview(target).also {
                        if (it.target != target || (it.status == IrisMetadataStatus.READY && it.change && it.token.isBlank())) {
                            throw IOException("O Olympus devolveu uma prévia inválida.")
                        }
                    }
                } catch (error: CancellationException) {
                    throw error
                } catch (error: IOException) {
                    if (error is NativeApiError && error.status == 429) {
                        return "${error.message} Consulta parcial · $cursor de ${targets.size}."
                    }
                    if (error is NativeApiError && (error.status == 401 || error.code == "drive_account_changed")) throw error
                    IrisMetadataRow(target, IrisMetadataStatus.PENDING, reason = error.message.orEmpty())
                }
            }
            results += row
            if (row.status == IrisMetadataStatus.READY) selected += target.file.id
            cursor++
        }
        return null
    }

    suspend fun apply(confirmed: Set<String>, progress: (Int, Int) -> Unit) {
        val ready = results.indices.filter { results[it].status == IrisMetadataStatus.READY && results[it].target.file.id in confirmed }
        for ((position, index) in ready.withIndex()) {
            currentCoroutineContext().ensureActive()
            val row = results[index]
            progress(position + 1, ready.size)
            try {
                gateway.apply(row)
                results[index] = row.copy(status = IrisMetadataStatus.UPDATED, token = "")
            } catch (error: CancellationException) {
                throw error
            } catch (error: IOException) {
                if (error is NativeApiError && (error.status in setOf(401, 429) || error.code == "drive_account_changed")) throw error
                results[index] = row.copy(status = IrisMetadataStatus.PENDING, reason = error.message.orEmpty(), token = "")
            }
            selected -= row.target.file.id
        }
    }
}
