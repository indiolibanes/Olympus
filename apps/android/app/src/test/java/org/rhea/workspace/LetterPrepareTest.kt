package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LetterPrepareTest {
    private fun preview(phase: String, reason: String = "") = LetterPreview("T", phase, 10, 0, reason, 2, 2, 0)

    @Test
    fun offersOnlyTheActionThePreviewAllows() {
        assertEquals(LetterStep.SEND, letterStep(preview("ready")))
        assertEquals(LetterStep.CREATE_REPLACEMENT, letterStep(preview("blocked", "destination")))
        assertEquals(LetterStep.CREATE_BACKUP, letterStep(preview("blocked", "backup")))
        assertNull(letterStep(preview("blocked", "occupied")))
        assertNull(letterStep(preview("reading")))
    }

    @Test
    fun describesAWork() {
        val work = LetterWork("Tidal Library", 2, 1, cover = false, fromRequests = true)
        assertEquals("Tidal Library · temporada 2", work.name)
        assertEquals("1 arquivo · sem capa · do Requests", work.summary)
        assertEquals("Numbers", letterName("#"))
    }

    @Test
    fun namesWhatAReviewFoundInBothLanguages() {
        val translator = java.io.File("src/main/assets/en.tsv").useLines { Translator.parse(it) }
        assertEquals("Principal · Obras sem capa: 3", letterIssue("main", "cover", 3))
        assertEquals("Backup · Arquivos repetidos: 13", letterIssue("backup", "duplicate", 13))
        assertEquals("Main · Works without a cover: 3", translator.translate(letterIssue("main", "cover", 3)))
        assertEquals("Backup · Repeated files: 13", translator.translate(letterIssue("backup", "duplicate", 13)))
    }
}
