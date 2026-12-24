package org.rhea.workspace

import android.content.Context
import android.net.Uri
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

internal enum class ShaftStage { CHECKING, MOVING, RENAMING, DELETING }
internal enum class ShaftScanPhase { READING, INDEXING, METADATA, COMPARING, PAGES, PLANNING }

internal data class ShaftScreenState(
    val stage: ShaftStage? = null,
    val scan: ShaftScan? = null,
    val done: Int = 0,
    val total: Int = 0,
    val pausing: Boolean = false,
    val leaveAfterPause: Boolean = false,
    val notice: String = "",
    val phase: ShaftScanPhase = ShaftScanPhase.READING,
    val found: Int? = null,
    val permissionLost: Boolean = false,
)

internal class ShaftSession private constructor(private val app: Context) {
    companion object {
        private var shared: ShaftSession? = null
        fun get(context: Context): ShaftSession =
            shared ?: ShaftSession(context.applicationContext).also { shared = it }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val pause = AtomicBoolean()
    private val mutable = MutableStateFlow(ShaftScreenState())
    val state = mutable.asStateFlow()

    fun resetSelection() {
        if (mutable.value.stage == null) mutable.value = ShaftScreenState()
    }

    fun check(uri: Uri) {
        run(ShaftStage.CHECKING) {
            val scan = ShaftStorage(app, uri).scan(pause::get, ::scanPhase, ::progress)
            mutable.update { it.copy(scan = scan) }
        }
    }

    fun move(uri: Uri) {
        val scan = mutable.value.scan?.takeIf { it.ready.isNotEmpty() } ?: return
        run(ShaftStage.MOVING) {
            val result = ShaftStorage(app, uri).apply(scan, pause::get, ::progress)
            notice(moveSummary(result.moved, result.conflicts, result.failed, result.paused))
        }
    }

    fun rename(uri: Uri) {
        val scan = mutable.value.scan?.takeIf { it.ready.any { row -> row.name != row.targetName } } ?: return
        run(ShaftStage.RENAMING) {
            val result = ShaftStorage(app, uri).renameOnly(scan, pause::get, ::progress)
            notice(buildString {
                append(counted(result.moved, "imagem renomeada.", "imagens renomeadas."))
                if (result.conflicts > 0) append(" ").append(counted(result.conflicts, "conflito ignorado.", "conflitos ignorados."))
                if (result.failed > 0) append(" ").append(images(result.failed)).append(" não foram renomeadas.")
                if (result.paused) append(" Renomeação pausada. Verifique novamente para retomar.")
            })
        }
    }

    /** Deletes the chosen identical copies and then reads the folder again. */
    fun deleteCopies(uri: Uri, chosen: Set<String>) {
        val scan = mutable.value.scan?.takeIf { it.duplicates.isNotEmpty() && chosen.isNotEmpty() } ?: return
        run(ShaftStage.DELETING) {
            val storage = ShaftStorage(app, uri)
            val result = storage.deleteCopies(scan.duplicates, chosen, pause::get, ::progress)
            notice(buildString {
                append(counted(result.moved, "cópia excluída do aparelho.", "cópias excluídas do aparelho."))
                if (result.failed > 0) append(" ").append(counted(result.failed, "não pôde ser excluída.", "não puderam ser excluídas."))
                if (result.paused) append(" Exclusão pausada.")
            })
            if (result.paused) return@run
            mutable.update { it.copy(stage = ShaftStage.CHECKING, done = 0, total = 0) }
            val fresh = storage.scan(pause::get, ::scanPhase, ::progress)
            mutable.update { it.copy(scan = fresh) }
        }
    }

    fun pause(leave: Boolean = false) {
        if (mutable.value.stage == null) return
        pause.set(true)
        mutable.update { it.copy(pausing = true, leaveAfterPause = it.leaveAfterPause || leave) }
    }

    fun notice(message: String) {
        mutable.update { it.copy(notice = message) }
    }

    private fun run(stage: ShaftStage, work: suspend () -> Unit) {
        if (mutable.value.stage != null) return
        val previous = mutable.value
        pause.set(false)
        mutable.value = ShaftScreenState(stage = stage)
        val operation = LibraryWork.start(app, "Organizar biblioteca local", ShaftMigrationActivity::class.java) {
            pause()
        }
        if (operation == null) {
            mutable.value = previous.copy(notice = "Não foi possível iniciar a operação em segundo plano. Volte ao app ou aguarde a operação em andamento.")
            return
        }
        scope.launch {
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (_: SecurityException) {
                mutable.update { it.copy(permissionLost = true,
                    notice = "O Android recusou o acesso à pasta. Autorize leitura e gravação novamente.") }
            } catch (error: IllegalArgumentException) {
                notice(error.message ?: "Verifique a pasta selecionada.")
            } catch (error: IOException) {
                notice(error.message ?: "A operação foi interrompida. Verifique a pasta para retomar.")
            } catch (_: Exception) {
                notice("A operação foi interrompida. Verifique a pasta para retomar.")
            } finally {
                mutable.update { it.copy(stage = null, pausing = false) }
                LibraryWork.finish(operation)
            }
        }
    }

    private fun scanPhase(phase: ShaftScanPhase, found: Int?) {
        mutable.update { it.copy(phase = phase, found = found, done = 0, total = 0) }
    }

    private fun progress(done: Int, total: Int) {
        mutable.update { it.copy(done = done, total = total) }
    }

    fun acknowledgeLeave() {
        mutable.update { it.copy(leaveAfterPause = false) }
    }
}
