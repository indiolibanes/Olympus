package org.rhea.workspace

/** Why the reader stopped a copy. The reader never sends caption text, only positions and names of parts. */
internal data class RebuildIssue(val code: String, val side: String = "", val detail: String = "",
    val postId: Long = 0, val telegramCode: String = "")

/** The reconstruction the reader reports in its queue. The rules below follow the hosted activity panel. */
internal data class RebuildActivity(
    val phase: String, val job: String = "", val letter: String = "", val total: Int = 0, val local: Int = 0,
    val backup: Int? = null, val useCurrentTopic: Boolean = false, val repairOf: Long = 0,
    val channelId: String = "", val topicId: Long = 0, val canResume: Boolean = false,
    val retryAt: Long = 0, val estimate: Int = 0, val issue: RebuildIssue? = null,
) {
    private val running get() = phase == "running" || phase == "waiting" || phase == "verifying"
    val canSuspend get() = job.isNotEmpty() && running
    val canCancel get() = job.isNotEmpty() && phase !in listOf("idle", "archived", "done", "cancelling", "suspending")
    val canContinue get() = job.isNotEmpty() && canResume && phase in listOf("stopped", "archived", "suspended")
    /** A repaired copy waits to take the place of the [NEW] topic. */
    val canPublish get() = phase == "done" && repairOf > 0 && topicId > 0
    /** A copy that still holds the queue: no other letter can be authorized until it ends. */
    val pending get() = running || phase in listOf("stopped", "suspended", "suspending", "cancelling", "legacy", "unreadable")
    val pill: String get() = when (phase) {
        "running" -> "Copiando"
        "waiting" -> "Em pausa"
        "verifying" -> "Conferindo"
        "stopped" -> "Parada"
        "suspending" -> "Pausando"
        "suspended" -> "Pausada"
        "cancelling" -> "Cancelando"
        "archived" -> "Arquivada"
        "done" -> "Concluída"
        else -> "Atenção"
    }

    val percent: Int get() {
        val sides = listOfNotNull(local, backup)
        val planned = total.toLong() * sides.size
        return if (planned == 0L) 0 else (sides.sum() * 100L / planned).coerceIn(0, 100).toInt()
    }

    private val topic get() = if (letter == "#") "Numbers 0-9" else "Letter $letter"

    /** The topic receiving the copy in the same group. */
    val localTopic get() = when {
        repairOf > 0 -> "$topic [NEW] [REPAIR $repairOf]"
        useCurrentTopic -> topic
        else -> "$topic [NEW]"
    }
    val backupTopic get() = topic
}

internal fun rebuildMessage(value: RebuildActivity): String = when (value.phase) {
    "idle" -> "Nenhuma reconstrução em andamento."
    "legacy" -> "Há um registro antigo sem identificação da letra. O leitor não conseguiu comprovar uma execução ativa."
    "unreadable" -> if (value.job.isNotEmpty())
        "O leitor não conseguiu validar o registro da reconstrução. Arquive-o para liberar uma nova tarefa."
        else "O leitor não conseguiu validar o registro da reconstrução. Verifique o armazenamento no Railway."
    "running" -> "Reconstrução em andamento na nuvem. Pode fechar o app."
    "waiting" -> "O Telegram pediu uma pausa. O leitor guarda o progresso e tenta novamente ao fim da espera."
    "verifying" -> "O leitor está conferindo as cópias registradas antes de continuar."
    "stopped" -> "Cópia interrompida. " +
        interruptionReason(value.issue, value.backup != null).ifEmpty { "O progresso verificado foi preservado." }
    "archived" -> "Cópia arquivada. A fila está livre. Você pode conferir e retomar esta cópia."
    "done" -> if (value.repairOf > 0) "Versão reparada conferida. Publique-a para substituir o tópico [NEW]."
        else "Última reconstrução concluída. A próxima escrita começa com os tópicos vazios."
    "cancelling" -> "Cancelamento solicitado. O leitor está encerrando a operação."
    "suspending" -> "Suspensão solicitada. O envio em curso pode terminar."
    "suspended" -> "Operação suspensa. O leitor preservou o progresso. Use Verificar e retomar para continuar."
    else -> "O leitor informou uma situação que este app ainda não conhece."
}

internal fun interruptionReason(issue: RebuildIssue?, hasBackup: Boolean): String {
    if (issue == null) return ""
    val place = when {
        issue.side == "source" -> "na origem"
        issue.side == "local" || (issue.side == "destination" && !hasBackup) -> "no [NEW]"
        issue.side == "destination" -> "no backup"
        else -> "no destino"
    }
    val post = if (issue.postId > 0) " (#${issue.postId})" else ""
    return when (issue.code) {
        "selection_changed" -> "O histórico de origem mudou desde a autorização."
        "destination_changed" -> "O histórico $place diverge das publicações registradas$post."
        "history_unverified" -> "O Telegram não confirmou o histórico $place."
        "receipt_unconfirmed" -> "O leitor não conseguiu confirmar uma publicação $place$post."
        "telegram_rejected" -> "O Telegram recusou o envio $place$post: ${issue.telegramCode}."
        "retries_exhausted" -> "O leitor interrompeu as tentativas no mesmo ponto. O progresso foi preservado."
        "unsupported_post" -> "O leitor encontrou uma publicação incompatível $place$post."
        else -> ""
    }
}

internal fun rebuildClock(seconds: Long): String {
    val total = seconds.coerceAtLeast(0)
    return "%02d:%02d".format(total / 60, total % 60)
}

/** What the reader answers when it has no activity to show, or refuses a request. */
internal fun rebuildState(state: String): String = when (state) {
    "disconnected" -> "O Telegram não está conectado. Conecte-o na página web do workspace."
    "unconfigured" -> "O leitor do Telegram não está configurado neste workspace."
    "mirror_disabled" -> "A reconstrução precisa ser habilitada no Railway."
    "access_required" -> "Sua sessão expirou. Entre no workspace novamente."
    "not_allowed" -> "A conta atual não tem acesso à reconstrução."
    "busy" -> "O leitor está em outra operação. Tente de novo em instantes."
    "rate_limited" -> "O Telegram pediu uma pausa. Aguarde antes de tentar de novo."
    "rebuild_cancel_conflict", "rebuild_suspend_conflict", "rebuild_resume_conflict" ->
        "A reconstrução mudou. Confira o estado atualizado antes de continuar."
    "rebuild_check_cancel_conflict", "rebuild_check_conflict" ->
        "A situação da conferência mudou. Confira o estado atualizado."
    else -> "O leitor não confirmou a operação. Confira o estado atualizado."
}

/** A destination that already holds posts, and how much of it exists nowhere else in the titular group. */
internal data class RebuildTopic(
    val group: String, val title: String, val topicId: Long = 0, val channelId: String = "",
    val total: Int = 0, val files: Int = 0, val missing: Int = 0, val examples: List<String> = emptyList(),
) {
    val name get() = title + if (group == "backup") " · backup" else " · grupo titular"
    val summary: String get() = when {
        missing > 0 -> "$missing de $files arquivos sem cópia no grupo titular"
        files == 0 -> "$total publicações, nenhuma com arquivo"
        files == 1 -> "1 arquivo, com cópia no grupo titular"
        else -> "$files arquivos, todos com cópia no grupo titular"
    }
}

/** The check of the destinations that runs on the reader, and the authorization that starts from it. */
internal data class RebuildCheck(
    val letter: String, val phase: String, val run: String = "", val retryAt: Long = 0,
    val reason: RebuildIssue? = null, val topics: List<RebuildTopic>? = null, val clearable: Boolean = false,
    val total: Int = 0, val detached: Int = 0, val authorized: Boolean = false,
    /** The reader can copy the files that exist only in a destination back to the letter first. */
    val backup: Boolean = false, val backedUp: Boolean = false,
) {
    val canCancel get() = run.isNotEmpty() && phase in listOf("queued", "checking", "waiting")
}

internal enum class CheckAction { AUTHORIZE, BACKUP, PREPARE, RETRY, CANCEL }

/** What the screen says about a check: where it is, what it means and the one thing left to do. */
internal data class CheckStep(
    val step: Int, val pill: String, val headline: String, val detail: String,
    val primary: CheckAction? = null, val secondary: CheckAction? = null,
)

internal fun checkStep(check: RebuildCheck, copyPending: Boolean, now: Long): CheckStep {
    val step = when (check.phase) {
        "queued", "checking" -> if (check.authorized)
            CheckStep(3, "Reescrevendo", "Reescrita autorizada",
                "O leitor confere as cópias, esvazia o que for preciso e começa a copiar. Pode fechar o app.",
                secondary = CheckAction.CANCEL)
        else CheckStep(1, "Conferindo", "Conferindo os destinos",
            "Nada é alterado nesta etapa. Pode fechar o app.", secondary = CheckAction.CANCEL)
        "waiting" -> {
            val seconds = (check.retryAt - now) / 1000
            CheckStep(if (check.authorized) 3 else 1, "Em pausa", "O Telegram pediu uma pausa",
                if (seconds > 0) "O leitor retoma sozinho em ${rebuildClock(seconds)}."
                else "O leitor retoma sozinho.", secondary = CheckAction.CANCEL)
        }
        "ready" -> CheckStep(2, "Falta autorizar", "Autorize a cópia",
            "Os destinos estão livres para ${check.total} publicações." + if (check.detached > 0)
                "\nRespostas que perdem a capa que respondiam: ${check.detached}." else "",
            primary = CheckAction.AUTHORIZE)
        "cancelled" -> CheckStep(1, "Cancelada", "Conferência cancelada",
            "Confira de novo quando quiser.", primary = CheckAction.RETRY)
        else -> blockedStep(check)
    }
    return if (copyPending && step.primary == CheckAction.AUTHORIZE) step.copy(
        detail = step.detail + "\nTermine ou cancele a cópia pendente antes de autorizar.", primary = null) else step
}

private fun blockedStep(check: RebuildCheck): CheckStep {
    fun stopped(headline: String, detail: String) =
        CheckStep(1, "Parada", headline, detail, secondary = CheckAction.RETRY)
    val code = check.reason?.code.orEmpty()
    if (check.backedUp) {
        return CheckStep(1, "Cópia feita", "Cópia de segurança guardada",
            "Os arquivos agora também estão no tópico atual da letra. Prepare a letra de novo para incluí-los " +
                "e autorizar a reescrita.", primary = CheckAction.PREPARE)
    }
    if (code == "destination_not_empty") {
        val topics = check.topics
        return when {
            check.reason?.detail == "archived_rebuild" -> stopped("Há uma cópia arquivada desta letra",
                "Retome a cópia arquivada em vez de reescrever.")
            check.clearable -> CheckStep(2, "Falta autorizar", "Autorize a reescrita",
                "Os tópicos abaixo já têm arquivos, e todos têm cópia no grupo titular. O leitor esvazia e " +
                    "escreve de novo, na ordem certa. Você não precisa apagar nada.",
                primary = CheckAction.AUTHORIZE, secondary = CheckAction.RETRY)
            topics == null -> CheckStep(1, "Conferir de novo", "Um destino já tem arquivos",
                "Confira de novo para o leitor verificar as cópias e liberar a autorização.",
                primary = CheckAction.RETRY)
            check.backup -> CheckStep(2, "Falta autorizar", "Autorize a cópia de segurança",
                "Há arquivos que só existem nos tópicos abaixo. O leitor os copia para o tópico atual da letra, " +
                    "sem apagar nada. Depois você prepara a letra de novo para reescrever.",
                primary = CheckAction.BACKUP, secondary = CheckAction.RETRY)
            topics.any { it.missing > 0 } -> stopped("Há arquivos sem cópia",
                "Nada é apagado enquanto eles existirem só no destino. Copie-os para o tópico atual da letra " +
                    "e confira de novo.")
            topics.isNotEmpty() -> stopped("A conta não pode apagar nesse grupo",
                "Dê à conta a permissão Apagar mensagens e confira de novo.")
            else -> stopped("O leitor não esvazia este tópico sozinho",
                "Nada foi apagado. Confira o tópico no Telegram e tente de novo.")
        }
    }
    return when (code) {
        "selection_changed" -> CheckStep(1, "Parada", "A origem mudou desde a seleção",
            "Prepare a letra de novo para montar outra seleção.", primary = CheckAction.PREPARE)
        "topic_missing" -> stopped("Falta um dos tópicos", "O leitor não encontrou um dos tópicos previstos.")
        "topic_closed" -> stopped("Um tópico está fechado", "Reabra o tópico no Telegram e confira de novo.")
        "topic_name" -> stopped("O nome de um tópico mudou", "Devolva o nome ao tópico e confira de novo.")
        "group_unavailable" -> stopped("O grupo não respondeu", "Confira se a conta continua no grupo.")
        "history_unverified" -> stopped("O Telegram não confirmou o histórico", "Confira de novo em instantes.")
        "" -> stopped("A conferência parou", "Confira de novo.")
        else -> stopped("A conferência parou", "O leitor informou o código $code.")
    }
}
