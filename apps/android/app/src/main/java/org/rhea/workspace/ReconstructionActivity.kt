package org.rhea.workspace

import android.app.AlertDialog
import android.content.res.ColorStateList
import android.os.Bundle
import android.widget.LinearLayout
import android.widget.ProgressBar
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val ENDPOINT = "/api/rhea/telegram-mtproto?op="
/** The queue answers with the whole authorized plan beside the progress, which can be several megabytes. */
private const val QUEUE_CHARS = 12 * 1024 * 1024
/** Resuming compares the topics with the journal before it answers. */
private const val RESUME_MILLIS = 100_000

private fun JSONObject.text(name: String) = if (isNull(name)) "" else optString(name)

private fun issueFrom(value: JSONObject?) = value?.let {
    RebuildIssue(it.text("code"), it.text("side"), it.text("detail"), it.optLong("postId"), it.text("telegramCode"))
}

private fun activityFrom(value: JSONObject) = RebuildActivity(
    phase = value.text("phase"), job = value.text("job"), letter = value.text("letter"),
    total = value.optInt("total"), local = value.optInt("local"),
    backup = if (value.has("backup")) value.optInt("backup") else null,
    useCurrentTopic = value.optBoolean("useCurrentTopic"), repairOf = value.optLong("repairOfTopicId"),
    channelId = value.optJSONObject("destination")?.text("channelId").orEmpty(),
    topicId = value.optJSONObject("destination")?.optLong("topicId") ?: 0,
    canResume = value.optBoolean("canResume"), retryAt = value.optLong("retryAt"),
    estimate = value.optInt("estimate"), issue = issueFrom(value.optJSONObject("issue")),
)

private fun checkFrom(value: JSONObject) = RebuildCheck(value.text("letter"), value.text("phase"),
    value.text("run"), value.optLong("retryAt"))

/** Follows and controls the reconstruction that the reader runs in the cloud, without opening the browser. */
class ReconstructionActivity : ModuleScreen() {
    private lateinit var content: LinearLayout
    private var activity: RebuildActivity? = null
    private var check: RebuildCheck? = null
    private var poller: Job? = null
    private var notice = ""

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.TELEGRAM, "Reconstrução", "A cópia das letras no Telegram")
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
        render()
    }

    override fun onResume() {
        super.onResume()
        open()
    }

    override fun onPause() {
        poller?.cancel()
        super.onPause()
    }

    /** The first reading goes through [work], which offers the sign-in; the next ones are silent. */
    private fun open() {
        poller?.cancel()
        work("Consultando o leitor…", replace = true) {
            val api = access ?: return@work
            refresh(api)
            follow(api)
        }
    }

    private fun follow(api: NativeAccess) {
        poller?.cancel()
        poller = scope.launch {
            while (true) {
                delay(if (activity?.phase == "waiting") 10_000L else 5_000L)
                try {
                    if (!busy) refresh(api)
                } catch (error: CancellationException) {
                    throw error
                } catch (error: NativeApiError) {
                    if (error.status == 401) {
                        open()
                        return@launch
                    }
                    disconnected(rebuildState(error.state))
                } catch (_: IOException) {
                    disconnected("Painel desconectado. O progresso abaixo é o último confirmado pelo leitor.")
                } catch (_: Exception) {
                    disconnected("O workspace retornou uma resposta inesperada.")
                }
            }
        }
    }

    private fun disconnected(text: String) {
        notice = text
        render()
    }

    private suspend fun refresh(api: NativeAccess) {
        val answer = try {
            api.request(ENDPOINT + "rebuildqueue", maxChars = QUEUE_CHARS)
        } catch (error: NativeApiError) {
            if (error.status == 401) throw error
            disconnected(rebuildState(error.state))
            return
        }
        val value = answer.optJSONObject("activity")
        notice = if (value == null) rebuildState(answer.text("state")) else ""
        if (value != null) activity = activityFrom(value)
        // The check is a second, smaller reading; losing it must not hide the copy.
        check = try {
            api.request(ENDPOINT + "rebuildcheckstatus").optJSONObject("check")?.let(::checkFrom)
        } catch (_: IOException) {
            check
        }
        render()
    }

    private fun render() {
        content.removeAllViews()
        if (notice.isNotEmpty()) content.alphaAdd(alphaText(notice, 14, alphaSkin().accent))
        val value = activity
        if (value != null) content.alphaAdd(panel(value), 8)
        check?.takeIf { it.phase != "ready" || value?.phase == "idle" }?.let { content.alphaAdd(checkPanel(it), 10) }
        content.alphaAdd(alphaChips(listOf(alphaChip("↻ Atualizar", false) { open() })), 14)
    }

    private fun panel(value: RebuildActivity) = alphaPanel(16).apply {
        if (value.letter.isNotEmpty()) addView(alphaText("Letra ${value.letter}", 18, weight = true))
        alphaAdd(alphaText(rebuildMessage(value), 14), 6)
        if (value.total > 0) {
            alphaAdd(alphaText("${value.percent}%", 30, alphaSkin().accent, weight = true), 10)
            alphaAdd(bar(value.percent, 100), 2)
            side(value.localTopic, value.local, value.total)
            value.backup?.let { side("Backup · " + value.backupTopic, it, value.total) }
        }
        if (value.phase == "waiting") {
            val seconds = (value.retryAt - System.currentTimeMillis()) / 1000
            alphaAdd(alphaText(if (seconds > 0) "Retomada em ${rebuildClock(seconds)}"
                else "Aguardando a retomada do leitor…", 13, alphaSkin().muted), 8)
        } else if (value.estimate > 0 && value.canSuspend) {
            alphaAdd(alphaText(if (value.estimate < 60) "Falta menos de 1 min"
                else "Falta cerca de ${(value.estimate + 59) / 60} min", 13, alphaSkin().muted), 8)
        }
        if (value.canSuspend) alphaAdd(alphaButton("Pausar") { pauseCopy(value.job) }, 12)
        if (value.canContinue) alphaAdd(alphaButton("Verificar e retomar", primary = true) { resumeCopy(value.job) }, 12)
        if (value.canPublish) alphaAdd(alphaButton("Publicar versão reparada", primary = true) { publish(value) }, 12)
        if (value.phase == "done" && value.channelId.isNotEmpty()) {
            alphaAdd(alphaButton("Abrir no Telegram") {
                openInTelegram("https://t.me/c/${value.channelId}/${value.topicId}")
            }, 8)
        }
        if (value.canCancel) {
            alphaAdd(alphaButton(if (value.letter.isEmpty()) "Arquivar registro" else "Cancelar reconstrução") {
                confirmCancel(value)
            }, 8)
        }
    }

    private fun LinearLayout.side(title: String, count: Int, total: Int) {
        alphaAdd(alphaText("$title · $count de $total verificadas", 13), 10)
        alphaAdd(bar(count, total), 2)
    }

    private fun bar(value: Int, total: Int) =
        ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = total
            progress = value
            progressTintList = ColorStateList.valueOf(alphaSkin().accent)
        }

    private fun checkPanel(value: RebuildCheck) = alphaPanel(14).apply {
        addView(alphaText("Conferência dos destinos", 15, weight = true))
        alphaAdd(alphaText(value.message, 13), 6)
        if (value.canCancel) alphaAdd(alphaButton("Cancelar conferência") {
            command("rebuildcheckcancel", JSONObject().put("run", value.run), "Cancelando a conferência no leitor…",
                "rebuild_check_cancelled")
        }, 10)
    }

    private fun pauseCopy(job: String) = command("rebuildsuspend", JSONObject().put("job", job),
        "Solicitando a suspensão…", "rebuild_suspend_requested")

    private fun resumeCopy(job: String) = command("rebuildresume", JSONObject().put("job", job),
        "Conferindo o registro e os tópicos do Telegram…", "rebuild_resume_requested", RESUME_MILLIS)

    private fun publish(value: RebuildActivity) = AlertDialog.Builder(this)
        .setTitle("Publicar a versão reparada?")
        .setMessage("Ela passa a ser o tópico ${value.localTopic.substringBefore(" [REPAIR")}. O tópico anterior é preservado.")
        .setPositiveButton("Publicar") { _, _ ->
            command("rebuildpromote", JSONObject().put("topicId", value.topicId),
                "Conferindo a versão reparada antes de publicar…", "rebuild_promoted", RESUME_MILLIS)
        }
        .setNegativeButton("Cancelar", null)
        .show()

    private fun confirmCancel(value: RebuildActivity) = AlertDialog.Builder(this)
        .setTitle(if (value.letter.isEmpty()) "Arquivar o registro pendente?"
            else "Cancelar a reconstrução da letra ${value.letter}?")
        .setMessage("O envio em curso pode terminar. O leitor interrompe os próximos envios, preserva as " +
            "publicações já feitas e libera outra reconstrução.")
        .setPositiveButton(if (value.letter.isEmpty()) "Arquivar" else "Cancelar reconstrução") { _, _ ->
            command("rebuildcancel", JSONObject().put("job", value.job), "Solicitando o encerramento…",
                "rebuild_cancel_requested")
        }
        .setNegativeButton("Voltar", null)
        .show()

    /** Sends one confirmed control to the reader and reads the queue again, whatever the answer was. */
    private fun command(operation: String, data: JSONObject, label: String, accepted: String, readMillis: Int = 0) =
        work(label) {
            val api = access ?: return@work
            val state = try {
                api.request(ENDPOINT + operation, data.put("confirm", true), readMillis = readMillis).text("state")
            } catch (error: NativeApiError) {
                if (error.status == 401) throw error
                error.state
            } catch (_: IOException) {
                ""
            }
            refresh(api)
            say(if (state == accepted) "" else rebuildState(state))
        }
}
