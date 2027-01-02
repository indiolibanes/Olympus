package org.rhea.workspace

/** What the reader's preparation says about one letter, and what the screen may offer next. */
internal data class LetterWork(val title: String, val season: Int, val files: Int, val cover: Boolean,
    val fromRequests: Boolean) {
    val name get() = if (season > 1) "$title · temporada $season" else title
    val summary get() = listOf(
        if (files == 1) "1 arquivo" else "$files arquivos",
        if (cover) "com capa" else "sem capa",
        if (fromRequests) "do Requests" else "já na letra",
    ).joinToString(" · ")
}

internal data class LetterPreview(val letter: String, val phase: String, val read: Int, val retryAt: Long,
    val reason: String, val publications: Int, val fromRequests: Int, val inTopic: Int,
    val occupied: Boolean = false) {
    val reading get() = phase == "reading"
    val ready get() = phase == "ready"
}

internal enum class LetterStep { CREATE_REPLACEMENT, CREATE_BACKUP, SEND }

/** The one action a preview offers. Every other reason only explains itself. */
internal fun letterStep(preview: LetterPreview): LetterStep? = when {
    preview.ready -> LetterStep.SEND
    preview.reason == "destination" -> LetterStep.CREATE_REPLACEMENT
    preview.reason == "backup" -> LetterStep.CREATE_BACKUP
    else -> null
}

internal fun letterName(letter: String) = if (letter == "#") "Numbers" else "Letra $letter"

internal fun letterReason(reason: String, letter: String): String = when (reason) {
    "destination" -> "Falta o tópico [NEW] desta letra no grupo principal."
    "backup" -> "Falta o tópico desta letra no grupo de backup."
    "occupied" -> "O tópico [NEW] já tem publicações. Nada é reescrito por esta tela."
    "nothing" -> "Não há publicações de ${letterName(letter)} no tópico nem no Requests."
    "multiple" -> "Há publicações em mais de um tópico desta letra. Deixe apenas uma origem."
    "review" -> "Há arquivos no Requests que precisam de revisão na página web antes da cópia."
    "empty" -> "Nenhuma publicação está disponível para cópia."
    "limit" -> "A letra passa do limite de publicações de uma cópia."
    "protected" -> "O Telegram protege publicações desta letra contra cópia."
    "requests" -> "O tópico Requests não foi identificado."
    "reference" -> "O Markdown com os nomes não foi reconhecido no Drive."
    "disconnected" -> rebuildState("disconnected")
    "busy" -> rebuildState("busy")
    "incomplete", "unreadable", "forum_cursor_invalid" -> "A leitura dos tópicos ficou incompleta. Prepare de novo."
    "timeout" -> "A leitura demorou demais. Prepare de novo."
    else -> "O leitor não conseguiu preparar a letra. Prepare de novo."
}

/** One kind of difference a letter review found in one of the two groups. */
internal fun letterIssue(group: String, kind: String, total: Int): String {
    val place = if (group == "backup") "Backup" else "Principal"
    val label = when (kind) {
        "name" -> "Nomes fora do padrão"
        "order" -> "Obras fora de ordem"
        "cover" -> "Obras sem capa"
        "repeated" -> "Capas repetidas"
        "letter" -> "Obras de outra letra"
        "duplicate" -> "Arquivos repetidos"
        else -> "Outras diferenças"
    }
    return "$place · $label: $total"
}
