package org.rhea.workspace

import android.content.Intent
import android.app.AlertDialog
import android.content.res.ColorStateList
import android.os.Bundle
import android.view.Gravity
import android.view.View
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

private fun topicFrom(value: JSONObject) = RebuildTopic(
    group = value.text("group"), title = value.text("title"), topicId = value.optLong("topicId"),
    channelId = value.text("channelId"), total = value.optInt("total"), files = value.optInt("files"),
    missing = value.optInt("missing"),
    examples = value.optJSONArray("examples")?.let { names -> (0 until names.length()).map(names::optString) }.orEmpty(),
)

private fun checkFrom(value: JSONObject) = RebuildCheck(
    letter = value.text("letter"), phase = value.text("phase"), run = value.text("run"),
    retryAt = value.optLong("retryAt"), reason = issueFrom(value.optJSONObject("reason")),
    topics = if (value.has("topics")) value.objects("topics").map(::topicFrom) else null,
    clearable = value.optBoolean("clearable"), total = value.optInt("total"),
    detached = value.optInt("detached"), authorized = value.optBoolean("authorized"),
    backup = value.optBoolean("backup"), backedUp = value.optBoolean("backedUp"),
)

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

    /** What still needs attention comes first; a finished copy takes one line. */
    private fun render() {
        content.removeAllViews()
        if (notice.isNotEmpty()) content.alphaAdd(alphaText(notice, 14, alphaSkin().accent))
        val value = activity
        val waiting = check
        val unfinished = value != null && (value.pending || value.canPublish || value.phase == "archived")
        if (value != null && unfinished) content.alphaAdd(copyCard(value), 8)
        if (waiting != null) content.alphaAdd(checkCard(waiting, value?.pending == true), 10)
        if (value != null && !unfinished) {
            if (value.phase == "done") content.alphaAdd(finishedRow(value), 10)
            else if (waiting == null) content.alphaAdd(idleCard(value), 8)
        }
        content.alphaAdd(alphaChips(listOf(alphaChip("↻ Atualizar", false) { open() })), 14)
    }

    private fun copyCard(value: RebuildActivity) = alphaPanel(16).apply {
        alphaAdd(heading(if (value.letter.isEmpty()) "Registro pendente" else "Letra ${value.letter}",
            value.pill, value.canContinue || value.canPublish))
        alphaAdd(steps(3), 12)
        alphaAdd(alphaText(rebuildMessage(value), 14), 12)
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
        if (value.canCancel) {
            alphaAdd(alphaButton(if (value.letter.isEmpty()) "Arquivar registro" else "Cancelar reconstrução") {
                confirmCancel(value)
            }, 8)
        }
    }

    private fun checkCard(value: RebuildCheck, copyPending: Boolean) = alphaPanel(16).apply {
        val state = checkStep(value, copyPending, System.currentTimeMillis())
        alphaAdd(heading("Letra ${value.letter}", state.pill, state.primary != null))
        alphaAdd(steps(state.step), 12)
        alphaAdd(alphaText(state.headline, 17, weight = true), 14)
        alphaAdd(alphaText(state.detail, 14, alphaSkin().muted), 4)
        value.topics.orEmpty().forEach { alphaAdd(topicRow(it), 10) }
        state.primary?.let { alphaAdd(actionButton(value, it, primary = true), 14) }
        state.secondary?.let { alphaAdd(actionButton(value, it, primary = false), 8) }
    }

    private fun actionButton(value: RebuildCheck, action: CheckAction, primary: Boolean) = when (action) {
        CheckAction.AUTHORIZE -> alphaButton(if (value.clearable) "Autorizar reescrita" else "Autorizar cópia", primary) {
            confirmAuthorization(value)
        }
        CheckAction.BACKUP -> alphaButton("Fazer cópia de segurança", primary) { confirmBackup(value) }
        CheckAction.PREPARE -> alphaButton("Preparar a letra de novo", primary) { openLetter(value.letter) }
        CheckAction.RETRY -> alphaButton("Conferir de novo", primary) {
            command("rebuildcheckretry", JSONObject().put("run", value.run), "Conferindo os destinos…",
                "rebuild_check")
        }
        CheckAction.CANCEL -> alphaButton(if (value.authorized) "Cancelar reescrita" else "Cancelar conferência", primary) {
            command("rebuildcheckcancel", JSONObject().put("run", value.run), "Cancelando a conferência no leitor…",
                "rebuild_check_cancelled")
        }
    }

    private fun heading(title: String, pill: String, asks: Boolean) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(alphaText(title, 22, weight = true), LinearLayout.LayoutParams(0, -2, 1f))
        val skin = alphaSkin()
        addView(alphaText(pill, 12, if (asks) skin.onAccent else skin.accent, weight = true).apply {
            background = alphaBackground(if (asks) skin.accent else skin.background, AlphaShape.TAG)
            setPadding(alphaDp(8), alphaDp(4), alphaDp(8), alphaDp(4))
        })
    }

    /** Check, authorize, copy: the bar of each step fills as the letter gets there. */
    private fun steps(current: Int) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        val skin = alphaSkin()
        listOf("Conferir", "Autorizar", "Copiar").forEachIndexed { index, label ->
            val number = index + 1
            val column = LinearLayout(this@ReconstructionActivity).apply {
                orientation = LinearLayout.VERTICAL
                addView(View(context).apply {
                    background = alphaBackground(if (number <= current) skin.accent else skin.rule, AlphaShape.TAG)
                }, LinearLayout.LayoutParams(-1, alphaDp(4)))
                alphaAdd(alphaText(if (number < current) "✓ $label" else "$number. $label", 12,
                    if (number == current) skin.text else skin.muted, weight = number == current), 6)
            }
            addView(column, LinearLayout.LayoutParams(0, -2, 1f).apply { if (index > 0) marginStart = alphaDp(6) })
        }
    }

    private fun topicRow(topic: RebuildTopic) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = alphaBackground(alphaSkin().background, AlphaShape.CONTROL)
        setPadding(alphaDp(12), alphaDp(10), alphaDp(12), alphaDp(10))
        alphaAdd(alphaText(topic.name, 14, weight = true))
        alphaAdd(alphaText((if (topic.missing > 0) "⚠ " else "✓ ") + topic.summary, 13,
            if (topic.missing > 0) alphaSkin().accent else alphaSkin().muted), 2)
        topic.examples.forEach { alphaAdd(alphaText(it, 12, alphaSkin().muted), 2) }
        if (topic.channelId.isNotEmpty()) {
            alphaAdd(alphaChip("Abrir no Telegram", false) {
                openInTelegram("https://t.me/c/${topic.channelId}/${topic.topicId}")
            }, 8, -2)
        }
    }

    private fun finishedRow(value: RebuildActivity) = alphaPanel(14).apply {
        val row = LinearLayout(this@ReconstructionActivity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        row.addView(LinearLayout(this@ReconstructionActivity).apply {
            orientation = LinearLayout.VERTICAL
            addView(alphaText("✓ Letra ${value.letter} copiada", 15, weight = true))
            addView(alphaText(if (value.backup == null) "${value.total} publicações conferidas"
                else "${value.total} publicações conferidas no grupo e no backup", 13, alphaSkin().muted))
        }, LinearLayout.LayoutParams(0, -2, 1f))
        if (value.channelId.isNotEmpty()) {
            row.addView(alphaChip("Abrir", false) {
                openInTelegram("https://t.me/c/${value.channelId}/${value.topicId}")
            }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = alphaDp(10) })
        }
        alphaAdd(row)
        if (value.letter.length == 1) {
            alphaAdd(alphaButton("Conferir se ficou correta") { openLetter(value.letter, review = true) }, 10)
        }
    }

    private fun idleCard(value: RebuildActivity) = alphaPanel(16).apply {
        alphaAdd(alphaText(rebuildMessage(value), 15, weight = true))
        alphaAdd(alphaButton("Preparar nova letra") {
            startActivity(Intent(this@ReconstructionActivity, LetterPrepareActivity::class.java))
        }, 12)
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

    private fun confirmAuthorization(value: RebuildCheck) {
        val message = if (value.clearable) value.topics.orEmpty().joinToString("\n") {
            "${it.name}: ${it.total} publicações serão apagadas e escritas de novo."
        } + "\nO leitor confere as cópias outra vez antes de apagar."
        else "O leitor vai copiar ${value.total} publicações para os destinos."
        AlertDialog.Builder(this)
            .setTitle(if (value.clearable) "Autorizar a reescrita da letra ${value.letter}?"
                else "Autorizar a cópia da letra ${value.letter}?")
            .setMessage(message)
            .setPositiveButton("Autorizar") { _, _ ->
                command("rebuildcheckapprove", JSONObject().put("run", value.run), "Autorizando no leitor…",
                    "rebuild_check")
            }
            .setNegativeButton("Voltar", null)
            .show()
    }

    private fun openLetter(letter: String, review: Boolean = false) = startActivity(
        Intent(this, LetterPrepareActivity::class.java)
            .putExtra(LetterPrepareActivity.EXTRA_LETTER, letter)
            .putExtra(LetterPrepareActivity.EXTRA_REVIEW, review))

    private fun confirmBackup(value: RebuildCheck) {
        val files = value.topics.orEmpty().filter { it.missing > 0 }
            .joinToString("\n") { "${it.name}: ${it.missing} arquivo(s) sem cópia." }
        AlertDialog.Builder(this)
            .setTitle("Fazer a cópia de segurança da letra ${value.letter}?")
            .setMessage("$files\nEles são copiados para o tópico atual da letra no grupo titular. Nada é apagado.")
            .setPositiveButton("Copiar") { _, _ ->
                command("rebuildcheckapprove", JSONObject().put("run", value.run), "Copiando no leitor…",
                    "rebuild_check")
            }
            .setNegativeButton("Voltar", null)
            .show()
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
