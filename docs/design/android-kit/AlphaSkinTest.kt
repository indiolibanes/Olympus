// Replaces app/src/test/java/org/rhea/workspace/AlphaSkinTest.kt when dist/android is adopted.
package org.rhea.workspace

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.pow

class AlphaSkinTest {
    @Test fun resolvesEveryThemeIndexAndFallsBackToTheWorkspace() {
        AlphaSkin.entries.forEachIndexed { index, skin -> assertEquals(skin, AlphaSkin.fromIndex(index)) }
        assertEquals(AlphaSkin.RHEA, AlphaSkin.fromIndex(-1))
        assertEquals(AlphaSkin.RHEA, AlphaSkin.fromIndex(AlphaSkin.entries.size))
    }

    @Test fun modulesStayDistinct() {
        assertEquals(AlphaSkin.entries.size, AlphaSkin.entries.map { it.background }.distinct().size)
    }

    @Test fun textAndControlsHaveReadableContrast() {
        for (skin in AlphaSkin.entries) {
            for (ground in listOf(skin.background, skin.card, skin.deepGlow, skin.glow)) {
                assertTrue("$skin text", contrast(skin.text, ground) >= 4.5)
                assertTrue("$skin muted", contrast(skin.muted, ground) >= 4.5)
            }
            assertTrue("$skin accent", contrast(skin.accent, skin.card) >= 4.5)
            assertTrue("$skin on accent", contrast(skin.onAccent, skin.accent) >= 4.5)
            assertTrue("$skin control border", contrast(skin.rule, skin.card) >= 3.0)
        }
    }

    private fun luminance(rgb: Int): Double {
        fun linear(shift: Int): Double {
            val srgb = ((rgb ushr shift) and 0xff) / 255.0
            return if (srgb <= .04045) srgb / 12.92 else ((srgb + .055) / 1.055).pow(2.4)
        }
        return .2126 * linear(16) + .7152 * linear(8) + .0722 * linear(0)
    }

    private fun contrast(a: Int, b: Int): Double {
        val x = luminance(a)
        val y = luminance(b)
        return (maxOf(x, y) + .05) / (minOf(x, y) + .05)
    }
}
