package org.rhea.workspace

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TranslatorTest {
    private val translator = File("src/main/assets/en.tsv").useLines { Translator.parse(it) }

    @Test fun translatesFixedTextAndFilledValues() {
        assertEquals("Local library", translator.translate("Biblioteca local"))
        assertEquals("Delete “photo.png”?", translator.translate("Excluir “photo.png”?"))
        assertEquals("Fetching what is missing… 2 of 8", translator.translate("Buscando o que falta… 2 de 8"))
    }

    @Test fun translatesPiecesAndCounts() {
        assertEquals("✓ on device · ✓ in Drive", translator.translate("✓ no aparelho · ✓ no Drive"))
        assertEquals("3 images moved.", translator.translate("3 imagens movidas."))
    }

    @Test fun leavesNamesAlone() {
        assertEquals("Retrato de Maria.png", translator.translate("Retrato de Maria.png"))
        assertEquals("画家", translator.translate("画家"))
    }

    @Test fun everyLineOfTheTableKeepsItsPlaceholders() {
        File("src/main/assets/en.tsv").forEachLine { line ->
            val (portuguese, english) = line.split('\t', limit = 2)
            assertTrue(line, english.isNotBlank())
            assertEquals(line, portuguese.split("{}").size, english.split("{}").size)
        }
    }
}
