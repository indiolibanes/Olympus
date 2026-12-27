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
    "rebuild_check_cancel_conflict" -> "A situação da conferência mudou. Confira o estado atualizado."
    else -> "O leitor não confirmou a operação. Confira o estado atualizado."
}

/** The check of the destinations that runs on the reader before a letter is authorized. */
internal data class RebuildCheck(val letter: String, val phase: String, val run: String = "", val retryAt: Long = 0) {
    val canCancel get() = run.isNotEmpty() && phase in listOf("queued", "checking", "waiting")

    val message: String get() = "Letra $letter · " + when (phase) {
        "queued" -> "Na fila do leitor. Pode fechar o app."
        "checking" -> "Em andamento no leitor. Pode fechar o app."
        "waiting" -> "O Telegram pediu uma pausa. O leitor retoma sozinho."
        "ready" -> "Conferência concluída. Falta revisar e autorizar."
        "cancelled" -> "Conferência cancelada."
        else -> "A conferência parou."
    }
}
