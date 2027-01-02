package org.rhea.workspace

import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout
import java.io.IOException
import kotlinx.coroutines.delay
import org.json.JSONObject

private const val ENDPOINT = "/api/rhea/telegram-mtproto?op="
/** A ready preview carries the whole plan, which can be several megabytes. */
private const val PREVIEW_CHARS = 12 * 1024 * 1024
/** Creating a topic lists the forum first. */
private const val CREATE_MILLIS = 100_000
private const val LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#"

private fun previewFrom(value: JSONObject) = LetterPreview(
    letter = value.optString("letter"), phase = value.optString("phase"), read = value.optInt("read"),
    retryAt = value.optLong("retryAt"), reason = value.optString("reason"),
    publications = value.optJSONObject("counts")?.optInt("publications") ?: 0,
    fromRequests = value.optJSONObject("counts")?.optInt("fromRequests") ?: 0,
    inTopic = value.optJSONObject("counts")?.optInt("inTopic") ?: 0,
    occupied = value.optBoolean("occupied"),
)

/** Prepares a new letter in the reader: preview, destination topic and the durable check, without the browser. */
class LetterPrepareActivity : ModuleScreen() {
    companion object {
        /** Opens the screen already working on a letter: preparing it again, or checking the result. */
        const val EXTRA_LETTER = "org.rhea.workspace.LETTER"
        const val EXTRA_REVIEW = "org.rhea.workspace.REVIEW"
    }

    private lateinit var content: LinearLayout
    private var letter = ""
    private var preparation: JSONObject? = null
    private var letterReview: JSONObject? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setUpModule(BrandMark.TELEGRAM, "Nova letra", "A prévia antes de copiar")
        content = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.alphaAdd(content, 10)
        letter = savedInstanceState?.getString("letter").orEmpty()
        render()
        val asked = intent.getStringExtra(EXTRA_LETTER).orEmpty()
        if (savedInstanceState != null || asked.length != 1 || asked !in LETTERS) return
        if (intent.getBooleanExtra(EXTRA_REVIEW, false)) {
            letter = asked
            review(asked)
        } else prepare(asked)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("letter", letter)
        super.onSaveInstanceState(outState)
    }

    private fun render() {
        content.removeAllViews()
        content.alphaAdd(alphaText("Escolha a letra. A prévia só lê o Telegram.", 14, alphaSkin().muted))
        LETTERS.chunked(9).forEach { row ->
            content.alphaAdd(alphaChips(row.map { value ->
                alphaChip(value.toString(), value.toString() == letter) { prepare(value.toString()) }
            }), 8)
        }
        if (letter.isNotEmpty()) content.alphaAdd(alphaButton("Verificar tópicos da letra $letter") { review(letter) }, 12)
        letterReview?.let { content.alphaAdd(reviewSummary(it), 10) }
        val value = preparation ?: return
        val preview = previewFrom(value)
        content.alphaAdd(summary(preview), 14)
        if (preview.reading) return
        value.objects("works").forEach { content.alphaAdd(workRow(it), 8) }
        value.objects("notes").forEach { content.alphaAdd(noteCard(it), 8) }
    }

    private fun summary(preview: LetterPreview) = alphaPanel(16).apply {
        alphaAdd(alphaText(letterName(preview.letter), 22, weight = true))
        if (preview.reading) {
            alphaAdd(alphaText("Lendo o Telegram · ${preview.read} publicações", 14), 8)
            val seconds = (preview.retryAt - System.currentTimeMillis()) / 1000
            if (seconds > 0) alphaAdd(alphaText("O Telegram pediu uma pausa: ${rebuildClock(seconds)}", 13,
                alphaSkin().muted), 4)
            return@apply
        }
        if (preview.publications > 0) {
            alphaAdd(alphaText("${preview.publications} publicações · ${preview.fromRequests} do Requests · " +
                "${preview.inTopic} já na letra", 14), 8)
        }
        if (preview.reason.isNotEmpty()) alphaAdd(alphaText(letterReason(preview.reason, preview.letter), 14,
            alphaSkin().accent), 8)
        if (preview.occupied && preview.ready) alphaAdd(alphaText("Os tópicos de destino já têm publicações. " +
            "A conferência mostra o que há neles e só reescreve com a sua autorização.", 14,
            alphaSkin().muted), 8)
        when (letterStep(preview)) {
            LetterStep.SEND -> alphaAdd(alphaButton("Enviar para conferência", primary = true) { send() }, 12)
            LetterStep.CREATE_REPLACEMENT -> alphaAdd(alphaButton("Criar tópico [NEW]", primary = true) {
                confirmTopic(preview.letter, "replacement")
            }, 12)
            LetterStep.CREATE_BACKUP -> alphaAdd(alphaButton("Criar tópico no backup", primary = true) {
                confirmTopic(preview.letter, "backup")
            }, 12)
            null -> alphaAdd(alphaButton("Preparar de novo") { prepare(preview.letter) }, 12)
        }
    }

    private fun workRow(value: JSONObject): LinearLayout {
        val work = LetterWork(value.optString("title"), value.optInt("season"), value.optInt("files"),
            value.optBoolean("cover"), value.optBoolean("fromRequests"))
        return alphaPanel(12).apply {
            alphaAdd(alphaText(work.name, 15, weight = true))
            alphaAdd(alphaText(work.summary, 13, if (work.cover) alphaSkin().muted else alphaSkin().accent), 2)
        }
    }

    private fun noteCard(value: JSONObject) = alphaPanel(12).apply {
        alphaAdd(alphaText("${value.optString("title")} (${value.optInt("total")})", 15, weight = true))
        val entries = value.optJSONArray("entries") ?: return@apply
        for (index in 0 until minOf(entries.length(), 20)) {
            alphaAdd(alphaText(entries.optString(index), 12, alphaSkin().muted), 2)
        }
    }

    /** Starts the reader's preparation and follows it until it has an answer. */
    private fun prepare(value: String) = work("Preparando ${letterName(value)}…", replace = true) {
        val api = access ?: return@work
        letter = value
        letterReview = null
        preparation = null
        render()
        follow(api, value)
    }

    private suspend fun follow(api: NativeAccess, value: String) {
        var answer = try {
            api.request(ENDPOINT + "rebuildprepare", JSONObject().put("letter", value))
        } catch (error: NativeApiError) {
            if (error.status == 401) throw error
            say(refusal(error.state))
            return
        }
        while (true) {
            val current = answer.optJSONObject("preparation")
            if (current == null || current.optString("letter") != value) {
                say(refusal(answer.optString("state")))
                return
            }
            preparation = current
            render()
            if (current.optString("phase") != "reading") return
            delay(4_000L)
            answer = try {
                api.request(ENDPOINT + "rebuildpreparestatus", maxChars = PREVIEW_CHARS)
            } catch (error: NativeApiError) {
                if (error.status == 401) throw error
                say(refusal(error.state))
                return
            } catch (error: IOException) {
                say(error.message ?: "Sem conexão com o workspace.")
                return
            }
        }
    }

    private fun review(value: String) = work("Conferindo os dois grupos…", replace = true) {
        val api = access ?: return@work
        letterReview = null
        render()
        val result = try {
            api.request(ENDPOINT + "rebuildletterreview", JSONObject().put("letter", value), readMillis = CREATE_MILLIS,
                maxChars = PREVIEW_CHARS)
        } catch (error: NativeApiError) {
            if (error.status == 401) throw error
            say(rebuildState(error.state))
            return@work
        }
        if (letter != value) return@work
        if (result.optString("state") != "rebuild_letter_review" || result.optString("letter") != value) {
            say("A conferência ficou pendente. Confira a fila e tente novamente.")
            return@work
        }
        letterReview = result
        render()
    }

    private fun reviewSummary(result: JSONObject) = alphaPanel(16).apply {
        val reason = result.optString("reason")
        val approval = result.optString("approval")
        alphaAdd(alphaText("Tópicos de $letter", 18, weight = true))
        for (topic in result.objects("topics")) {
            val group = if (topic.optString("group") == "backup") "Backup" else "Principal"
            val selected = if (topic.optBoolean("selected")) " · destino da reconstrução" else ""
            val total = if (topic.optBoolean("unread")) "não lido" else "${topic.optInt("total")} publicações"
            alphaAdd(alphaText("$group · ${topic.optString("title")} · $total$selected", 13), 6)
        }
        val message = when (reason) {
            "receipt" -> "O leitor ainda não tem um registro concluído com os dois destinos."
            "copies" -> "As publicações atuais diferem do registro da reconstrução."
            "content" -> "Há diferenças de nomes, ordem, capas ou letra."
            "unique" -> "Há conteúdo antigo sem cópia confirmada nos destinos."
            "reference" -> "Conecte o Drive para conferir com o Markdown de referência."
            "history" -> "O Telegram não confirmou a lista ou o histórico dos tópicos."
            "permission" -> "O leitor precisa de permissão para organizar os dois grupos."
            "settled" -> "A letra já está organizada."
            "draft" -> "Há um reparo pendente. Confira a reconstrução antes de organizar a letra."
            else -> if (approval.isNotEmpty()) "Os dois destinos conferem." else "A conferência ficou pendente."
        }
        alphaAdd(alphaText(message, 14), 8)
        val replaced = result.objects("replaced").count()
        if (replaced > 0) alphaAdd(alphaText("Capas antigas substituídas: $replaced", 13), 6)
        for (issue in result.objects("issues")) {
            alphaAdd(alphaText(letterIssue(issue.optString("group"), issue.optString("kind"), issue.optInt("total")), 13,
                weight = true), 10)
            val examples = issue.optJSONArray("examples") ?: continue
            for (index in 0 until examples.length()) {
                alphaAdd(alphaText(examples.optString(index), 12, alphaSkin().muted), 2)
            }
        }
        if (reason in setOf("receipt", "copies", "content", "unique")) {
            alphaAdd(alphaButton("Solicitar reescrita", primary = true) { prepare(letter) }, 10)
        }
        if (reason == "history") {
            alphaAdd(alphaButton("Conferir de novo", primary = true) { review(letter) }, 10)
            alphaAdd(alphaButton("Preparar a letra") { prepare(letter) }, 8)
        }
        if (approval.isNotEmpty()) {
            alphaAdd(alphaButton("Revisar exclusão e renomeação", primary = true) { confirmReview(result, approval) }, 10)
        }
    }

    private fun confirmReview(result: JSONObject, approval: String) {
        val value = result.optString("letter")
        val count = result.objects("topics").count { it.optString("group") == "main" && !it.optBoolean("selected") }
        val replaced = result.objects("replaced").map { it.optString("old") }.toList()
        val covers = if (replaced.isEmpty()) "" else
            "\n\nCapas antigas substituídas: ${replaced.size}\n" + replaced.joinToString("\n") { "• $it" }
        AlertDialog.Builder(this)
            .setTitle("Organizar a letra $value?")
            .setMessage("Os destinos verificados passam a se chamar $value. A exclusão de $count tópico(s) no grupo " +
                "principal é definitiva. Os outros tópicos do backup ficam como $value [OLD]." + covers)
            .setPositiveButton("Confirmar") { _, _ -> applyReview(approval, replaced.size) }
            .setNegativeButton("Voltar", null)
            .show()
    }

    private fun applyReview(approval: String, replaced: Int) = work("Organizando os tópicos…") {
        val api = access ?: return@work
        letterReview = null
        render()
        val state = try {
            val body = JSONObject().put("approval", approval).put("confirm", true)
            if (replaced > 0) body.put("replaced", replaced)
            api.request(ENDPOINT + "rebuildletterapply", body,
                readMillis = CREATE_MILLIS).optString("state")
        } catch (error: NativeApiError) {
            if (error.status == 401) throw error
            error.state
        }
        say(when (state) {
            "rebuild_letter_done" -> "Letra organizada nos dois grupos."
            "rebuild_letter_partial" -> "A organização foi parcial. Verifique a letra novamente para continuar."
            else -> "A exclusão não foi confirmada. Verifique a letra novamente."
        })
    }

    private fun refusal(state: String) = when (state) {
        "rebuild_prepare_blocked" ->
            "Conecte o Google Drive em Armazenamento e confira se o Markdown de referência está lá."
        "rebuild_prepare_conflict" -> "O leitor está preparando outra letra. Aguarde e tente de novo."
        else -> rebuildState(state)
    }

    private fun confirmTopic(value: String, target: String) {
        val where = if (target == "backup") "no grupo de backup" else "no grupo principal"
        AlertDialog.Builder(this)
            .setTitle("Criar o tópico de ${letterName(value)}?")
            .setMessage("Um tópico vazio é criado $where. Nada é copiado nem apagado agora.")
            .setPositiveButton("Criar") { _, _ -> createTopic(value, target) }
            .setNegativeButton("Voltar", null)
            .show()
    }

    private fun createTopic(value: String, target: String) = work("Criando o tópico…") {
        val api = access ?: return@work
        val state = try {
            api.request(ENDPOINT + "rebuilddestinations", JSONObject().put("letter", value).put("target", target),
                readMillis = CREATE_MILLIS).optString("state")
        } catch (error: NativeApiError) {
            if (error.status == 401) throw error
            error.state
        }
        if (state != "rebuild_topic_ready") {
            say("O tópico não foi criado. Confira no Telegram se ele já existe, fechado ou repetido.")
            return@work
        }
        preparation = null
        render()
        follow(api, value)
    }

    /** The check reads both sides again; copying still needs the authorization on the next screen. */
    private fun send() = work("Enviando para a conferência…") {
        val api = access ?: return@work
        val selection = preparation?.optJSONObject("selection") ?: return@work
        val state = try {
            api.request(ENDPOINT + "rebuildcheck", JSONObject().put("selection", selection),
                maxChars = PREVIEW_CHARS).optString("state")
        } catch (error: NativeApiError) {
            if (error.status == 401) throw error
            error.state
        }
        if (state != "rebuild_check") {
            say(rebuildState(state))
            return@work
        }
        startActivity(Intent(this, ReconstructionActivity::class.java))
        finish()
    }
}
